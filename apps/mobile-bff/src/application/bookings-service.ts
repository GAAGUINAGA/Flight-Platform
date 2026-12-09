import { badGateway, PublicError, validationFailed } from '../domain/errors';
import { maskDocument } from '../domain/privacy';
import { GatewayClient } from './gateway-client';
import { assertStatusIdentity, asJson, asList, bookingSegment, endpoint, isObject, money, originLocalDate, paymentReferenceFor, pick, statusView, V2, validStatusBody, type Json } from './mobile-service';
import type { Clock, RequestContext } from './ports';
import { addBaggageInput, bookingIdParam, cancelBookingInput, changeSeatsInput, check, confirmDateChangeInput, dateChangeQuotesInput, flightDate, flightNumber, idempotencyKeyHeader, listBookingsQuery } from './validation';

/**
 * M3 — mis reservas, postventa, check-in y pases (E07, E12 a E22). Vistas con lista blanca (nada del Gateway sale si no está aquí), identidad de cada respuesta,
 * agregadores con partes opcionales que se degradan (§2.3.1) y escrituras que exigen `Idempotency-Key`. El dueño lo decide el Gateway con el token: un recurso
 * de otro usuario responde 404, indistinguible de uno inexistente. La app no envía importes: la referencia del pago simulado la arma el BFF desde la clave.
 */

/** Claves de `_links` del Gateway → acciones de la app. Solo se ofrecen las que el servidor ofrece; la app no deduce reglas de negocio. */
const ACTIONS: ReadonlyArray<readonly [string, string]> = [['check-in', 'CHECK_IN'], ['seats', 'CHANGE_SEATS'], ['baggage-options', 'ADD_BAGGAGE'], ['date-change-search', 'CHANGE_DATE'], ['issue-tickets', 'ISSUE_TICKETS'], ['cancel', 'CANCEL']];
export const actionsOf = (links: unknown): string[] => { const present = asJson(links); return ACTIONS.filter(([key]) => key in present).map(([, action]) => action); };

const INACTIVE: ReadonlySet<string> = new Set(['CANCELLED', 'FAILED']);
/** Estados de una parte opcional que tumban toda la respuesta: el token no sirve o el límite de ritmo del Gateway. Lo demás se degrada. */
const PROPAGATED: ReadonlySet<number> = new Set([401, 429]);
const MAX_LIST_PAGES = 3;
const FLIGHT_STATUS_LIMIT = 4;

export const validBookingList = (body: unknown): boolean => isObject(body) && Array.isArray(body.items) && body.items.every((item) => isObject(item) && typeof item.bookingId === 'string' && typeof item.pnr === 'string' && typeof item.status === 'string');
export const validBookingDetail = (body: unknown): boolean => isObject(body) && typeof body.bookingId === 'string' && typeof body.pnr === 'string' && typeof body.status === 'string' && isObject(body.grandTotal) && typeof body.createdAt === 'string';
export const validPasses = (body: unknown): boolean => isObject(body) && Array.isArray(body.boardingPasses) && body.boardingPasses.every((pass) => isObject(pass) && typeof pass.passengerId === 'string' && typeof pass.segmentId === 'string' && typeof pass.barcode === 'string');
const validObject = (body: unknown): boolean => isObject(body);
const validList = (body: unknown): boolean => Array.isArray(body) && body.every(isObject);
/** El 202 de las escrituras puede venir sin cuerpo. */
const validOptionalObject = (body: unknown): boolean => body === undefined || isObject(body);

const listItemView = (raw: unknown): Json => { const b = asJson(raw); return { ...pick(b, ['bookingId', 'pnr', 'status', 'origin', 'destination', 'departureDate']), grandTotal: money(b.grandTotal), availableActions: actionsOf(b._links) }; };
const seatsOf = (p: Json): Json[] => asList(p.assignedSeats).map((seat) => pick(seat, ['segmentId', 'seatNumber']));
const detailItinerary = (raw: unknown): Json => {
  const i = asJson(raw); const option = asJson(asList(i.pricingOptions)[0]);
  return { ...pick(i, ['itineraryId']), ...pick(option, ['cabinClass', 'fareBrand']), segments: asList(i.segments).map(bookingSegment) };
};
export const bookingDetailView = (raw: unknown): Json => {
  const b = asJson(raw);
  return {
    ...pick(b, ['bookingId', 'pnr', 'status', 'createdAt', 'updatedAt', 'holdId']), grandTotal: money(b.grandTotal),
    itineraries: asList(b.itineraries).map(detailItinerary),
    passengers: asList(b.passengers).map((p) => ({ ...pick(p, ['passengerId', 'passengerType', 'firstName', 'lastName']), documentNumberMasked: maskDocument(p.documentNumber), assignedSeats: seatsOf(p), extraBaggage: asList(p.extraBaggage).map((e) => pick(e, ['itineraryId', 'quantity'])) })),
    tickets: asList(b.tickets).map((t) => pick(t, ['ticketId', 'passengerId', 'eTicketNumber', 'status'])),
    availableActions: actionsOf(b._links)
  };
};
/** Solo lo que la app dibuja del pase. El código (`barcode`) es el contenido exacto del QR; nunca se registra. */
const passView = (raw: unknown): Json => { const p = asJson(raw); return pick(p, ['passengerId', 'segmentId', 'seat', 'boardingGroup', 'boardingPosition', 'gate', 'barcode', 'barcodeType']); };
const passesOf = (body: unknown): Json[] => asList(asJson(body).boardingPasses).map(passView);

interface SegmentRef { segmentId: unknown; flightNumber: unknown; departure: Json; arrival: Json }
const segmentsOf = (detail: Json): SegmentRef[] => asList(detail.itineraries).flatMap((i) => asList(i.segments)).map((s) => ({ segmentId: s.segmentId, flightNumber: s.flightNumber, departure: asJson(s.departure), arrival: asJson(s.arrival) }));
const departureMs = (s: SegmentRef): number => Date.parse(String(s.departure.at));

export class BookingsService {
  constructor(private readonly gateway: GatewayClient, private readonly clock: Clock) {}

  private path(id: string, tail = ''): string { return `${V2}/bookings/${id}${tail}`; }
  private requireKey(key: unknown): string {
    const parsed = idempotencyKeyHeader.safeParse(key);
    if (!parsed.success) throw validationFailed([{ path: 'Idempotency-Key', passengerIndex: null, passengerId: null, field: 'Idempotency-Key', uiField: 'Idempotency-Key', itemIndex: null, reason: key === undefined ? 'REQUIRED' : 'INVALID_FORMAT' }]);
    return parsed.data;
  }
  /** «Hoy» en la zona del aeropuerto de origen (el Gateway entrega fechas de salida del origen). Una zona desconocida usa UTC: solo afecta a qué pestaña cae un viaje del día. */
  private today(origin: unknown): string {
    try { const day = originLocalDate(new Date(this.clock.now()).toISOString(), origin); if (day) return day; } catch { /* zona desconocida */ }
    return new Date(this.clock.now()).toISOString().slice(0, 10);
  }
  private inScope(scope: 'upcoming' | 'past', item: Json): boolean {
    const status = String(item.status); const departure = typeof item.departureDate === 'string' ? item.departureDate : undefined; const today = this.today(item.origin);
    if (scope === 'upcoming') return !INACTIVE.has(status) && (departure === undefined || departure >= today);
    return status !== 'CANCELLED' && (status === 'FAILED' || (departure !== undefined && departure < today));
  }

  /** E12. `scope` se traduce a los filtros del contrato v2: `cancelled` es un filtro del servidor; `upcoming` y `past` filtran por fecha de salida aquí, leyendo hasta 3 páginas para llenar la solicitada. El cursor sale sin tocar. */
  async list(ctx: RequestContext, query: unknown): Promise<Json> {
    const input = check(listBookingsQuery, query);
    const out: Json[] = []; let cursor = input.cursor; let next: string | null = null;
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const response = await this.gateway.read(ctx, { method: 'GET', path: `${V2}/bookings`, query: { limit: String(input.limit), ...(cursor ? { cursor } : {}), ...(input.pnr ? { pnr: input.pnr } : {}), ...(input.scope === 'cancelled' ? { status: 'CANCELLED' } : {}) }, auth: true, accept: [200], validate: validBookingList });
      const body = asJson(response.body); const items = asList(body.items).map(listItemView);
      out.push(...(input.scope === 'cancelled' ? items : items.filter((item) => this.inScope(input.scope as 'upcoming' | 'past', item))));
      next = typeof body.nextCursor === 'string' && body.nextCursor !== '' ? body.nextCursor : null;
      if (input.scope === 'cancelled' || out.length >= input.limit || next === null || next === cursor) break;
      cursor = next;
    }
    return { items: out, nextCursor: next };
  }

  /** Una parte opcional de un agregador: falla sin tumbar la respuesta, salvo el token o el límite de ritmo. */
  private async optional<T>(parts: Json[], part: string, run: () => Promise<T>): Promise<T | undefined> {
    try { return await run(); } catch (error) {
      if (!(error instanceof PublicError) || PROPAGATED.has(error.httpStatus) || error.violation?.startsWith('identity:')) throw error; // una identidad que no coincide NUNCA se degrada
      parts.push({ part, code: error.code, retryable: error.retryable }); return undefined;
    }
  }

  private async flightStatusOf(ctx: RequestContext, segment: SegmentRef): Promise<Json | null> {
    const number = check(flightNumber, segment.flightNumber);
    const date = check(flightDate, originLocalDate(segment.departure.at, segment.departure.iataCode));
    const response = await this.gateway.read(ctx, { method: 'GET', path: `${V2}/flights/${number}/status`, query: { date }, accept: [200, 404], validate: validStatusBody });
    if (response.status === 404) return null; // sin estado para ese vuelo y fecha: no es una falla
    const view = statusView(response.body); assertStatusIdentity(view, number, date);
    return view;
  }

  /** E07 (agregador). Obligatoria: la lista. Opcionales: el detalle de hasta 3 candidatas y el estado del vuelo del próximo tramo. Hasta 5 llamadas al Gateway. */
  async home(ctx: RequestContext): Promise<Json> {
    const response = await this.gateway.read(ctx, { method: 'GET', path: `${V2}/bookings`, query: { limit: '20' }, auth: true, accept: [200], validate: validBookingList });
    const all = asList(asJson(response.body).items).map(listItemView);
    const bookings = all.filter((item) => this.inScope('upcoming', item)).sort((a, b) => String(a.departureDate ?? '9999').localeCompare(String(b.departureDate ?? '9999')));
    const degraded: Json[] = []; const data: Json = { bookings };
    const candidates = bookings.filter((item) => item.status === 'CONFIRMED').slice(0, 3);
    if (candidates.length === 0) return { data, degraded };
    const now = this.clock.now();
    const details = await Promise.all(candidates.map((candidate) => this.optional(degraded, 'bookingDetail', async () => {
      const raw = await this.gateway.read(ctx, { method: 'GET', path: this.path(String(candidate.bookingId)), auth: true, accept: [200], validate: validBookingDetail });
      const view = bookingDetailView(raw.body); if (String(view.bookingId).toLowerCase() !== String(candidate.bookingId).toLowerCase()) throw badGateway('identity:bookingId');
      return { candidate, view };
    })));
    let best: { candidate: Json; segment: SegmentRef } | undefined;
    for (const found of details) {
      if (!found) continue;
      const next = segmentsOf(found.view).filter((s) => departureMs(s) > now).sort((a, b) => departureMs(a) - departureMs(b))[0];
      if (next && (!best || departureMs(next) < departureMs(best.segment))) best = { candidate: found.candidate, segment: next };
    }
    if (!best) { if (details.every((found) => found === undefined)) data.nextTrip = { booking: candidates[0] }; return { data, degraded }; }
    const nextTrip: Json = { booking: best.candidate, ...pick({ segmentId: best.segment.segmentId, flightNumber: best.segment.flightNumber }, ['segmentId', 'flightNumber']), departure: endpoint(best.segment.departure), arrival: endpoint(best.segment.arrival) };
    const flightStatus = await this.optional(degraded, 'flightStatus', () => this.flightStatusOf(ctx, best.segment));
    if (flightStatus) nextTrip.flightStatus = flightStatus;
    data.nextTrip = nextTrip;
    return { data, degraded };
  }

  /** Los pases de la reserva. `409` (aún no hay pases) y `404` tras haber leído la reserva son «sin pases», no una falla. */
  private async passesOf(ctx: RequestContext, id: string): Promise<Json[]> {
    const response = await this.gateway.read(ctx, { method: 'GET', path: this.path(id, '/boarding-passes'), auth: true, accept: [200], validate: validPasses }).catch((error: unknown) => {
      if (error instanceof PublicError && error.category === 'CONFLICT') return undefined;
      throw error;
    });
    if (response === undefined) return [];
    const body = asJson(response.body); if (typeof body.bookingId !== 'string' || body.bookingId.toLowerCase() !== id.toLowerCase()) throw badGateway('identity:bookingId'); // v2 exige bookingId: si falta o no coincide, no se entregan los códigos
    return passesOf(response.body);
  }

  /** E13 (agregador). Obligatoria: la reserva. Opcionales: los pases y el estado de hasta 4 vuelos. Hasta 6 llamadas al Gateway. */
  async detail(ctx: RequestContext, bookingId: string): Promise<Json> {
    const id = check(bookingIdParam, bookingId);
    const response = await this.gateway.read(ctx, { method: 'GET', path: this.path(id), auth: true, accept: [200], validate: validBookingDetail });
    const raw = asJson(response.body); const booking = bookingDetailView(raw);
    if (String(booking.bookingId).toLowerCase() !== id.toLowerCase()) throw badGateway('identity:bookingId');
    const degraded: Json[] = [];
    const hasPasses = 'boarding-passes' in asJson(raw._links);
    const segments = segmentsOf(booking).sort((a, b) => departureMs(a) - departureMs(b)).slice(0, FLIGHT_STATUS_LIMIT);
    const [passes, statuses] = await Promise.all([
      hasPasses ? this.optional(degraded, 'passes', () => this.passesOf(ctx, id)) : Promise.resolve([] as Json[]),
      Promise.all(segments.map((segment) => this.optional(degraded, `flight:${String(segment.segmentId)}`, () => this.flightStatusOf(ctx, segment))))
    ]);
    const flights = segments.map((segment, index) => ({ segmentId: segment.segmentId, ...(statuses[index] ? { flightStatus: statuses[index] } : {}) }));
    return { data: { booking, passes: passes ?? null, flights }, degraded };
  }

  /** E22. */
  async passes(ctx: RequestContext, bookingId: string): Promise<Json> {
    const id = check(bookingIdParam, bookingId);
    const response = await this.gateway.read(ctx, { method: 'GET', path: this.path(id, '/boarding-passes'), auth: true, accept: [200], validate: validPasses });
    const body = asJson(response.body); if (typeof body.bookingId !== 'string' || body.bookingId.toLowerCase() !== id.toLowerCase()) throw badGateway('identity:bookingId'); // v2 exige bookingId: si falta o no coincide, no se entregan los códigos
    return { passes: passesOf(response.body) };
  }

  /** E21 (agregador). Obligatoria: el check-in (con clave). Opcional: los pases; si fallan, el check-in NO se repite. */
  async checkIn(ctx: RequestContext, bookingId: string, key: unknown): Promise<Json> {
    const id = check(bookingIdParam, bookingId); const idempotencyKey = this.requireKey(key);
    const response = await this.gateway.effect(ctx, { method: 'POST', path: this.path(id, '/check-in'), auth: true, idempotencyKey, accept: [200], validate: validObject });
    const raw = asJson(response.body);
    if (String(raw.bookingId).toLowerCase() !== id.toLowerCase()) throw badGateway('identity:bookingId');
    const checkIn = {
      bookingId: raw.bookingId, status: raw.status,
      passengers: asList(raw.checkedInPassengers).map((p) => ({ ...pick(p, ['passengerId', 'status']), segments: asList(p.segments).map((s) => pick(s, ['segmentId', 'seat', 'status'])) }))
    };
    const degraded: Json[] = [];
    const passes = await this.optional(degraded, 'passes', () => this.passesOf(ctx, id));
    return { data: { checkIn, passes: passes ?? null }, degraded };
  }

  /** E14. */
  async baggageOptions(ctx: RequestContext, bookingId: string): Promise<Json> {
    const id = check(bookingIdParam, bookingId);
    const response = await this.gateway.read(ctx, { method: 'GET', path: this.path(id, '/baggage-options'), auth: true, accept: [200], validate: validList });
    return { options: asList(response.body).map((o) => ({ ...pick(o, ['passengerId', 'itineraryId', 'maxAllowed', 'alreadyPurchased']), price: money(o.price) })) };
  }

  /** E15. La referencia del pago simulado sale de la `Idempotency-Key`: el mismo valor en cada reintento. */
  async addBaggage(ctx: RequestContext, bookingId: string, key: unknown, body: unknown): Promise<Json> {
    const id = check(bookingIdParam, bookingId); const input = check(addBaggageInput, body); const idempotencyKey = this.requireKey(key);
    const response = await this.gateway.effect(ctx, { method: 'POST', path: this.path(id, '/baggage'), body: { ...input, payment: { paymentReference: paymentReferenceFor('ok', idempotencyKey) } }, auth: true, idempotencyKey, accept: [200, 202], validate: validOptionalObject });
    const raw = asJson(response.body);
    if ((raw.passengerId !== undefined && raw.passengerId !== input.passengerId) || (raw.itineraryId !== undefined && raw.itineraryId !== input.itineraryId)) throw badGateway('identity:baggage');
    return { outcome: response.status === 202 ? 'PENDING' : 'COMPLETED', passengerId: input.passengerId, itineraryId: input.itineraryId, ...(Number.isInteger(raw.totalBaggage) ? { totalBaggage: raw.totalBaggage } : {}) };
  }

  /** E16 (atómico: todos los asientos o ninguno). */
  async changeSeats(ctx: RequestContext, bookingId: string, key: unknown, body: unknown): Promise<Json> {
    const id = check(bookingIdParam, bookingId); const input = check(changeSeatsInput, body); const idempotencyKey = this.requireKey(key);
    const response = await this.gateway.effect(ctx, { method: 'PUT', path: this.path(id, '/seats'), body: { seats: input.seats }, auth: true, idempotencyKey, accept: [200], validate: validObject });
    const raw = asJson(response.body);
    if (String(raw.bookingId).toLowerCase() !== id.toLowerCase()) throw badGateway('identity:bookingId');
    return { bookingId: raw.bookingId, seats: asList(raw.seats).map((s) => pick(s, ['passengerId', 'segmentId', 'previousSeatNumber', 'seatNumber', 'status'])) };
  }

  /** E17: solo lectura aunque sea POST; cada oferta vence en `expiresAt`. */
  async quoteDateChange(ctx: RequestContext, bookingId: string, body: unknown): Promise<Json> {
    const id = check(bookingIdParam, bookingId); const input = check(dateChangeQuotesInput, body);
    const response = await this.gateway.read(ctx, { method: 'POST', path: this.path(id, '/date-change/search'), body: { changes: input.changes }, auth: true, accept: [200], validate: validList });
    return { offers: asList(response.body).map((o) => ({ ...pick(o, ['changeOfferId', 'expiresAt']), segments: asList(o.segments).map(bookingSegment), priceDifference: pick(asJson(o.priceDifference), ['fareDifference', 'taxDifference', 'changeFee', 'totalToPay']) })) };
  }

  /** E18. 200 → COMPLETED; 202 → PENDING (`CHANGE_PENDING`). */
  async confirmDateChange(ctx: RequestContext, bookingId: string, key: unknown, body: unknown): Promise<Json> {
    const id = check(bookingIdParam, bookingId); const input = check(confirmDateChangeInput, body); const idempotencyKey = this.requireKey(key);
    const request = { changeOfferId: input.changeOfferId, ...(input.withPayment ? { payment: { paymentReference: paymentReferenceFor('ok', idempotencyKey) } } : {}) };
    const response = await this.gateway.effect(ctx, { method: 'POST', path: this.path(id, '/date-change'), body: request, auth: true, idempotencyKey, accept: [200, 202], validate: validBookingDetail });
    const view = bookingSummaryOf(response.body);
    if (String(view.bookingId).toLowerCase() !== id.toLowerCase()) throw badGateway('identity:bookingId');
    return { outcome: response.status === 202 || view.status === 'CHANGE_PENDING' ? 'PENDING' : 'COMPLETED', booking: view };
  }

  /** E19. */
  async cancellationQuote(ctx: RequestContext, bookingId: string): Promise<Json> {
    const id = check(bookingIdParam, bookingId);
    const response = await this.gateway.read(ctx, { method: 'GET', path: this.path(id, '/cancellation-quote'), auth: true, accept: [200], validate: (b) => isObject(b) && typeof b.quoteId === 'string' });
    return pick(asJson(response.body), ['quoteId', 'isRefundable', 'refundAmount', 'penaltyAmount', 'currency', 'expiresAt']);
  }

  /** E20: con la `quoteId` vigente. Un 410 `QUOTE_EXPIRED` pide cotizar de nuevo. */
  async cancel(ctx: RequestContext, bookingId: string, key: unknown, body: unknown): Promise<Json> {
    const id = check(bookingIdParam, bookingId); const input = check(cancelBookingInput, body); const idempotencyKey = this.requireKey(key);
    const response = await this.gateway.effect(ctx, { method: 'POST', path: this.path(id, '/cancel'), body: { quoteId: input.quoteId, reasonCode: input.reasonCode, ...(input.reason ? { reason: input.reason } : {}) }, auth: true, idempotencyKey, accept: [200, 202], validate: (b) => isObject(b) && typeof b.bookingId === 'string' && typeof b.status === 'string' });
    const raw = asJson(response.body);
    if (String(raw.bookingId).toLowerCase() !== id.toLowerCase()) throw badGateway('identity:bookingId');
    // Nunca sale el identificador del reembolso ni la referencia del pago original.
    return { ...pick(raw, ['bookingId', 'pnr', 'status', 'cancelledAt']), ...(isObject(raw.refund) ? { refund: pick(raw.refund, ['amount', 'penaltyAmount', 'currency', 'status']) } : {}) };
  }
}

/** La reserva tal como la devuelve un cambio de fecha: igual que la confirmación de la compra. */
const bookingSummaryOf = (raw: unknown): Json => {
  const b = asJson(raw);
  return {
    ...pick(b, ['bookingId', 'pnr', 'status', 'createdAt', 'holdId']), grandTotal: money(b.grandTotal),
    ...(Array.isArray(b.itineraries) ? { itineraries: asList(b.itineraries).map((i) => ({ ...pick(i, ['itineraryId']), segments: asList(i.segments).map(bookingSegment) })) } : {}),
    ...(Array.isArray(b.passengers) ? { passengers: asList(b.passengers).map((p) => ({ ...pick(p, ['passengerId', 'passengerType', 'firstName', 'lastName']), documentNumberMasked: maskDocument(p.documentNumber) })) } : {})
  };
};
