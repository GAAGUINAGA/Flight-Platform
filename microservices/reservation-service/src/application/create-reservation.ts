import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { compensate } from './compensation';
import { decimalToMinor, DomainError, minorToDecimal, withSpan } from '@flight-platform/shared';
import { validatePassengers } from '../domain/passengers';
import { generatePnr } from '../domain/pnr';
import { allocationOf, deterministicEventId, eventExtra, isV2Reservation, ticketSummary, withHeldSeats } from './allocation';
import { AncillariesPort, EventPublisher, InventoryPort, PaymentVerifier, PricingPort, TicketingPort } from './ports';
import { ReservationStore, StoredReservation } from './reservation-store';
export interface CreateReservationInput { ownerId: string; holdId: string; passengers: unknown[]; payment: { paymentReference: string }; idempotencyKey: string; paymentChannel?: string; deferIssuanceFailure?: boolean; webMaxActiveBookings?: number; webMaxPassengersPerDay?: number; }
const isPositiveInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
/** Canal WEB sin topes completos y validos = configuracion faltante: se rechaza (INVALID_ARGUMENT) sin insertar ni tocar el pago. BOOKING no lleva topes. Sin datos personales en el registro. */
function webLimitsOf(input: CreateReservationInput): { maxActiveBookings: number; maxPassengersPerDay: number } | undefined {
  if (input.paymentChannel !== 'WEB') return undefined;
  if (!isPositiveInteger(input.webMaxActiveBookings) || !isPositiveInteger(input.webMaxPassengersPerDay)) {
    new Logger('CreateReservation').error('Configuración faltante: el canal WEB llegó sin topes válidos (webMaxActiveBookings/webMaxPassengersPerDay); creación rechazada antes de insertar.');
    throw new DomainError('VALIDATION_FAILED');
  }
  return { maxActiveBookings: input.webMaxActiveBookings, maxPassengersPerDay: input.webMaxPassengersPerDay };
}
type CreateReservationResult =StoredReservation & { tickets?: unknown[] };
export class CreateReservation {
  private readonly pending = new Map<string, Promise<CreateReservationResult>>();
  private serial: Promise<void> = Promise.resolve();
  constructor(private readonly store: ReservationStore, private readonly pricing: PricingPort, private readonly payment: PaymentVerifier, private readonly ancillaries: AncillariesPort, private readonly inventory: InventoryPort, private readonly ticketing: TicketingPort, private readonly events: EventPublisher) {}
  async execute(input: CreateReservationInput): Promise<CreateReservationResult> {
    const lock = `${input.ownerId}:${input.idempotencyKey}`; const active = this.pending.get(lock); if (active) return active;
    // Span `reserva.crear` (F12d2 T6) con hijos `precio`, `inventario`, `pago_simulado` y `persistir`: nombres de etapa, nunca identificadores.
    const operation = this.serial.then(() => withSpan('reserva.crear', {}, () => this.create(input))); this.serial = operation.then(() => undefined, () => undefined); this.pending.set(lock, operation); try { return await operation; } finally { this.pending.delete(lock); }
  }
  /** Un paso de compensación que falla no debe reemplazar el error original (la causa): se registra aparte, solo con el paso y un código acotado (sin datos personales), y se sigue con los demás pasos. */
  private compensate(step: string, operation: () => Promise<unknown>): Promise<void> { return compensate('CreateReservation', step, operation); }
  /**
   * REGLA 3 (ADR-fixCompra-01): guardar la reserva falló DESPUÉS del pago; se busca quién tiene la referencia.
   * (1) Nadie, o la búsqueda falla: se anula el pago (preferible a dejarlo cobrado sin reserva).
   * (2) Esta misma operación (mismo id, o mismo dueño y misma clave de idempotencia): la reserva quedó guardada a pesar del error; se marca FAILED, se anula el pago y se libera el hold y los asientos.
   * (3) Otra compra: no se anula (el pago es de esa compra).
   * Nunca lanza: el error original lo devuelve quien llama.
   */
  private async settleFailedSave(input: CreateReservationInput, reservationId: string): Promise<void> {
    const reference = input.payment.paymentReference;
    let holder: StoredReservation | undefined; let lookupFailed = false;
    try { holder = await this.store.findByPaymentReference(reference); } catch { lookupFailed = true; }
    if (lookupFailed) { await this.compensate('store.findByPaymentReference', () => Promise.reject(new Error('lookup failed'))); }
    if (holder && !(holder.id === reservationId || (holder.ownerId === input.ownerId && holder.idempotencyKey === input.idempotencyKey))) return; // (3)
    if (holder) { // (2)
      const saved = holder;
      saved.status = 'FAILED'; saved.changes.push({ changedAt: new Date().toISOString(), description: 'FAILED' });
      await this.compensate('store.update', () => this.store.update(saved));
    }
    await this.compensate('payment.void', () => this.payment.void({ paymentReference: reference }));
    if (holder) {
      await this.compensate('pricing.releaseHold', async () => { await this.pricing.releaseHold?.({ holdId: input.holdId, ownerId: input.ownerId }); });
      await this.compensate('ancillaries.releaseHeldSeats', async () => { await this.ancillaries.releaseHeldSeats?.({ holdId: input.holdId, ownerId: input.ownerId }); });
    }
  }

  private async create(input: CreateReservationInput): Promise<CreateReservationResult> {
    const limits = webLimitsOf(input); // Falla cerrado (ADR-F12c-03): antes de cualquier lectura, insercion o efecto (pago incluido).
    const existing = await this.store.findByIdempotency(input.ownerId, input.idempotencyKey); if (existing) return existing;
    const used = await this.store.findByPaymentReference(input.payment.paymentReference); if (used) throw new DomainError('PAYMENT_REFERENCE_INVALID');
    const hold = await withSpan('precio', {}, () => this.pricing.getHold({ holdId: input.holdId, ownerId: input.ownerId })); if (hold.status !== 'HELD' || new Date(hold.expiresAt) <= new Date()) throw new DomainError('OFFER_NO_LONGER_AVAILABLE');
    validatePassengers(input.passengers as never[], hold.passengersBreakdown);
    // Asientos apartados en el hold (ADR-F12b2fix-01): sin asientos en la reserva se usan los del hold, en el orden de los pasajeros.
    const held = await this.ancillaries.getHeldSeats?.({ holdId: input.holdId, ownerId: input.ownerId }) ?? [];
    const passengers = withHeldSeats(input.passengers, held);
    const itineraryPrices = hold.itineraries as Array<{ itineraryId: string; pricingOptions: Array<{ extraCheckedBaggagePrice?: { currency: string; total: string } }> }>;
    let expectedMinor = decimalToMinor(hold.lockedPrice.total);
    for (const passenger of input.passengers as Array<{ extraBaggage?: Array<{ itineraryId: string; quantity: number }> }>) for (const bag of passenger.extraBaggage ?? []) {
      const itinerary = itineraryPrices.find((item) => item.itineraryId === bag.itineraryId);
      const price = itinerary?.pricingOptions?.[0]?.extraCheckedBaggagePrice;
      if (!price || price.currency !== hold.lockedPrice.currency) throw new DomainError('VALIDATION_FAILED');
      expectedMinor += decimalToMinor(price.total) * bag.quantity;
    }
    if (!Number.isSafeInteger(expectedMinor)) throw new DomainError('VALIDATION_FAILED');
    const grandTotal = { ...hold.lockedPrice, total: minorToDecimal(expectedMinor) };
    if (hold.itineraries.length === 0) throw new DomainError('VALIDATION_FAILED');
    const allowanceItems = (hold.itineraries as Array<{ itineraryId: string; pricingOptions: Array<{ baggageAllowance?: { checkedBaggageIncluded?: number } }> }>).flatMap((itinerary) => {
      const included = itinerary.pricingOptions?.[0]?.baggageAllowance?.checkedBaggageIncluded;
      if (!Number.isInteger(included) || included! < 0) throw new DomainError('VALIDATION_FAILED');
      return (input.passengers as Array<{ passengerId: string; passengerType: string }>).map((passenger) => ({ passengerId: passenger.passengerId, itineraryId: itinerary.itineraryId, checkedBaggageIncluded: passenger.passengerType === 'INFANT' ? 0 : included! }));
    });
    // REGLA 1 (ADR-fixCompra-01): todo lo que puede rechazar el pedido (itinerarios, franquicias y la cabina de cada asiento) se valida ANTES de verificar el pago.
    const { assignments, baggage } = allocationOf(passengers, hold.itineraries);
    // El PNR se genera ANTES de tocar el pago: solo consulta que no exista (no es un efecto); la unicidad final la garantiza la base al insertar.
    const pnr = await generatePnr(async (candidate) => Boolean(await this.store.findByPnr(candidate)));
    const paymentResult = await withSpan('pago_simulado', {}, () => this.payment.verify({ paymentReference: input.payment.paymentReference, currency: grandTotal.currency, total: grandTotal.total, ...(input.paymentChannel ? { channel: input.paymentChannel } : {}) }));
    // REGLA 1: UN solo bloque protector desde que el pago queda verificado hasta que la reserva queda persistida. CUALQUIER error aquí (también los que se añadan en el futuro) anula el pago y devuelve el ORIGINAL.
    const reservationId = randomUUID();
    let reservation: StoredReservation;
    try {
    reservation = { id: reservationId, ownerId: input.ownerId, pnr, status: paymentResult === 'PENDING' ? 'PENDING_PAYMENT' : 'PENDING', holdId: input.holdId, paymentReference: input.payment.paymentReference, idempotencyKey: input.idempotencyKey, passengers, itineraries: hold.itineraries, grandTotal, changes: [], attempts: 0, ...(input.paymentChannel ? { paymentChannel: input.paymentChannel } : {}) };
    // Canal WEB (ADR-F12c-03): los topes por dueño los aplica el almacén dentro de la transacción que inserta; los socios (BOOKING) no tienen topes.
      await withSpan('persistir', {}, () => this.store.create(reservation, limits));
    } catch (error) {
      await this.settleFailedSave(input, reservationId);
      throw error;
    }
    try { await this.ancillaries.registerBaggageAllowance({ bookingId: reservation.id, ownerId: input.ownerId, allowances: allowanceItems }); }
    catch (error) { reservation.status = 'FAILED'; reservation.changes.push({ changedAt: new Date().toISOString(), description: 'FAILED' }); await this.compensate('store.update', () => this.store.update(reservation)); await this.compensate('payment.void', () => this.payment.void({ paymentReference: input.payment.paymentReference })); throw error; }
    if (paymentResult === 'PENDING') return reservation;
    try { if (assignments.length || held.length) await this.ancillaries.reserveSeats({ bookingId: reservation.id, ownerId: input.ownerId, assignments, ...(held.length ? { holdId: input.holdId } : {}) }); if (baggage.length) await this.ancillaries.reserveBaggage({ bookingId: reservation.id, ownerId: input.ownerId, baggage }); await withSpan('inventario', {}, () => this.inventory.consumeHold({ holdId: input.holdId, ownerId: input.ownerId, reservationId: reservation.id })); } catch (error) { reservation.status = 'FAILED'; reservation.changes.push({ changedAt: new Date().toISOString(), description: 'FAILED' }); await this.compensate('store.update', () => this.store.update(reservation)); await this.compensate('ancillaries.releaseAll', () => this.ancillaries.releaseAll({ bookingId: reservation.id, ownerId: input.ownerId, ...(held.length ? { restoreHold: true } : {}) })); await this.compensate('payment.void', () => this.payment.void({ paymentReference: input.payment.paymentReference })); await this.compensate('events.publish', () => this.events.publish({ ownerId: input.ownerId, eventType: 'booking.failed', bookingId: reservation.id, pnr: reservation.pnr, status: reservation.status, extra: eventExtra(reservation, { errorCode: error instanceof DomainError ? error.code : 'PNR_CREATION_FAILED' }) })); throw error; } reservation.status = 'TICKET_ISSUING'; reservation.changes.push({ changedAt: new Date().toISOString(), description: 'TICKET_ISSUING' }); await this.store.update(reservation);
    let tickets: unknown[];
    try {
      tickets = await this.ticketing.issueTickets({ bookingId: reservation.id, ownerId: input.ownerId, passengers, itineraries: hold.itineraries, requestId: reservation.id });
      if (tickets.some((ticket) => (ticket as { status?: string }).status !== 'ISSUED')) throw new DomainError('TICKET_ISSUANCE_FAILED');
    } catch (error) {
      // La reserva ya consumió el hold y queda en TICKET_ISSUING: ResumePending reintenta. Con `deferIssuanceFailure` (v2) se devuelve así, para responder 202.
      if (input.deferIssuanceFailure) return reservation;
      throw error;
    }
    reservation.status = 'CONFIRMED'; reservation.changes.push({ changedAt: new Date().toISOString(), description: 'CONFIRMED' }); await this.store.update(reservation); if (assignments.length) await this.ancillaries.confirmSeats({ bookingId: reservation.id, ownerId: input.ownerId });
    await this.events.publish({ ownerId: input.ownerId, eventType: 'booking.confirmed', bookingId: reservation.id, pnr: reservation.pnr, status: reservation.status, extra: eventExtra(reservation) });
    // Evento adicional solo de v2: si falla no deshace una reserva ya confirmada (el feed y el reintento de Booking lo cubren).
    if (isV2Reservation(reservation)) await this.events.publish({ ownerId: input.ownerId, eventType: 'booking.ticket_issued', bookingId: reservation.id, pnr: reservation.pnr, status: reservation.status, eventId: deterministicEventId(reservation.id, 'booking.ticket_issued'), extra: eventExtra(reservation, { paymentReference: reservation.paymentReference, tickets: ticketSummary(tickets) }) }).catch(() => undefined);
    return { ...reservation, tickets };
  }
}
