import { badGateway, notFound, PublicError, validationFailed } from '../domain/errors';
import { maskDocument } from '../domain/privacy';
import { GatewayClient } from './gateway-client';
import { validatePassengers } from './passenger-validation';
import type { Clock, RequestContext } from './ports';
import { assertSearchRules } from './search-validation';
import { AIRPORTS } from '../vendor/airports';
import { zoneOf } from '../vendor/airport-zones';
import { check, createBookingInput, flightDate, flightNumber, holdIdParam, holdInput, idempotencyKeyHeader, offerIdParam, searchInput, segmentIdsQuery, validatePassengersInput } from './validation';

export type Json = Record<string, unknown>;
export const V2 = '/api/v2/vuelos';
export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Lo que el BFF exige de un 200 del Gateway (H3.2): campos obligatorios del contrato; si falta alguno es 502, nunca un 200 con datos incompletos. */
export const validSearchBody = (body: unknown): boolean => isObject(body) && Number.isInteger(body.totalOffers) && Array.isArray(body.offers)
  && body.offers.every((offer) => isObject(offer) && typeof offer.offerId === 'string' && Array.isArray(offer.itineraries) && offer.grandTotal !== undefined && offer.grandTotal !== null);
export const validStatusBody = (body: unknown): boolean => isObject(body) && typeof body.flightNumber === 'string' && body.flightNumber !== '' && typeof body.status === 'string' && body.status !== '';
export const asJson = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
/** Un elemento que no es un objeto se vuelve `{}` (nunca se descarta en silencio): la validación de salida lo rechaza por sus campos obligatorios. */
export const asList = (value: unknown): Json[] => (Array.isArray(value) ? value.map((entry) => asJson(entry)) : []);
export const pick = (source: Json, keys: readonly string[]): Json => Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));

/**
 * IDENTIDAD de la respuesta (auditoría MOVIL #6, H6.3): que el cuerpo cumpla el esquema no basta, tiene que ser la respuesta a lo que se pidió.
 * Una respuesta de otro vuelo, de otra fecha o de otra ruta es un 502; el registro lleva solo la regla que falló (`identity:...`), sin valores ni PII.
 */
const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
/**
 * Fecha LOCAL (`AAAA-MM-DD`) del instante en la zona del aeropuerto de origen (tabla del BFF, §3.7; auditoría MOVIL #7, H7.1). El Gateway entrega las horas en UTC:
 * nunca se compara el día UTC ni el prefijo del texto. Aeropuerto fuera de la tabla → 502 `identity:originZone`.
 */
export function originLocalDate(timestamp: unknown, origin: unknown): string | undefined {
  const zone = typeof origin === 'string' ? zoneOf(origin) : undefined;
  if (zone === undefined) throw badGateway('identity:originZone');
  const instant = typeof timestamp === 'string' ? new Date(timestamp) : undefined;
  if (instant === undefined || Number.isNaN(instant.getTime())) return undefined;
  let formatter = zoneFormatters.get(zone);
  if (formatter === undefined) { formatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }); zoneFormatters.set(zone, formatter); }
  const found: Record<string, string> = {};
  for (const part of formatter.formatToParts(instant)) found[part.type] = part.value;
  return `${found.year}-${found.month}-${found.day}`;
}
export function assertStatusIdentity(view: Json, number: string, date: string): void {
  if (view.flightNumber !== number) throw badGateway('identity:flightNumber');
  if (view.date !== date) throw badGateway('identity:date');
  const departure = asJson(view.departure);
  if (originLocalDate(departure.scheduledAt, departure.iataCode) !== date) throw badGateway('identity:scheduledAt');
}
function assertSearchIdentity(offers: Json[], requested: ReadonlyArray<{ origin: string; destination: string; departureDate: string }>): void {
  offers.forEach((offer) => {
    const itineraries = asList(offer.itineraries);
    if (itineraries.length !== requested.length) throw badGateway('identity:itineraries');
    itineraries.forEach((itinerary, index) => {
      const want = requested[index]; const segments = asList(itinerary.segments);
      const first = segments[0]; const last = segments[segments.length - 1];
      if (first === undefined || last === undefined) throw badGateway('identity:segments');
      if (asJson(first.departure).iataCode !== want.origin) throw badGateway('identity:origin');
      if (asJson(last.arrival).iataCode !== want.destination) throw badGateway('identity:destination');
      if (originLocalDate(asJson(first.departure).at, want.origin) !== want.departureDate) throw badGateway('identity:departureDate');
    });
  });
}

// ---- M2: la compra. Vistas con lista blanca (nada del Gateway sale si no está aquí) y comprobaciones de forma del cuerpo del Gateway. ----
export const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEAT_NUMBER = /^\d{1,3}[A-Z]$/;
const SEAT_STATUSES: ReadonlySet<string> = new Set(['AVAILABLE', 'HELD', 'BOOKED', 'TICKETED', 'CHECKED_IN', 'BOARDED']);
/** Un mapa que el BFF no puede dibujar es una parte fallida (502 dentro del agregador: la compra sigue sin asientos), nunca un mapa a medias. */
export const validSeatMapBody = (body: unknown): boolean => isObject(body) && typeof body.segmentId === 'string' && Array.isArray(body.cabins) && body.cabins.every((cabin) => isObject(cabin) && typeof cabin.cabinClass === 'string'
  && Array.isArray(cabin.rows) && cabin.rows.every((row) => isObject(row) && Number.isInteger(row.rowNumber) && Array.isArray(row.seats)
    && row.seats.every((seat) => isObject(seat) && typeof seat.seatNumber === 'string' && SEAT_NUMBER.test(seat.seatNumber) && typeof seat.status === 'string' && SEAT_STATUSES.has(seat.status))));
export const validHoldBody = (body: unknown): boolean => isObject(body) && typeof body.holdId === 'string' && UUID_TEXT.test(body.holdId) && typeof body.status === 'string' && typeof body.expiresAt === 'string' && isObject(body.lockedPrice);
export const validHoldStatusBody = (body: unknown): boolean => isObject(body) && typeof body.status === 'string' && Number.isInteger(body.remainingSeconds) && isObject(body.lockedPrice);
export const validBookingBody = (body: unknown): boolean => isObject(body) && typeof body.bookingId === 'string' && typeof body.pnr === 'string' && typeof body.status === 'string' && isObject(body.grandTotal) && typeof body.createdAt === 'string';
const seatMapView = (raw: unknown): Json => {
  const m = asJson(raw);
  return { segmentId: m.segmentId, cabins: asList(m.cabins).map((cabin) => ({ cabinClass: cabin.cabinClass, rows: asList(cabin.rows).map((row) => ({ rowNumber: row.rowNumber,
    seats: asList(row.seats).map((seat) => ({ seatNumber: seat.seatNumber, status: seat.status, characteristics: Array.isArray(seat.characteristics) ? seat.characteristics : [] })) })) })) };
};
/** `CONSUMED` en el estado de una retención significa que la compra ya se aplicó (la app lo usa para no comprar dos veces). */
const holdView = (raw: unknown): Json => { const h = asJson(raw); return { ...pick(h, ['holdId', 'status', 'expiresAt', 'ttlMinutes']), lockedPrice: money(h.lockedPrice) }; };
const holdStatusView = (raw: unknown): Json => { const h = asJson(raw); return { ...pick(h, ['holdId', 'status', 'expiresAt', 'remainingSeconds']), lockedPrice: money(h.lockedPrice) }; };
export const bookingSegment = (raw: unknown): Json => { const s = asJson(raw); return { ...pick(s, ['segmentId', 'flightNumber', 'marketingCarrier', 'operatingCarrier']), departure: endpoint(s.departure), arrival: endpoint(s.arrival) }; };
/** Lo que la confirmación muestra. Nunca la referencia de pago, el canal, el número de documento completo ni los enlaces internos. */
export const bookingView = (raw: unknown): Json => {
  const b = asJson(raw);
  return {
    ...pick(b, ['bookingId', 'pnr', 'status', 'createdAt', 'holdId']), grandTotal: money(b.grandTotal),
    ...(Array.isArray(b.itineraries) ? { itineraries: asList(b.itineraries).map((i) => ({ ...pick(i, ['itineraryId']), segments: asList(i.segments).map(bookingSegment) })) } : {}),
    ...(Array.isArray(b.passengers) ? { passengers: asList(b.passengers).map((p) => ({ ...pick(p, ['passengerId', 'passengerType', 'firstName', 'lastName']), documentNumberMasked: maskDocument(p.documentNumber) })) } : {})
  };
};
/** La referencia del pago SIMULADO la arma el BFF a partir de la `Idempotency-Key` (la misma en cada reintento): el APK no lleva las cadenas `pay_ok_*`. Nunca sale hacia la app. */
export const paymentReferenceFor = (scenario: 'ok' | 'denied' | 'pending', idempotencyKey: string): string => `pay_${scenario}_${idempotencyKey.replace(/-/g, '').toLowerCase()}`.slice(0, 64);
export const outcomeOf = (status: number, booking: Json): 'COMPLETED' | 'PENDING' => (status === 202 ? 'PENDING' : status === 201 ? 'COMPLETED' : booking.status === 'CONFIRMED' ? 'COMPLETED' : 'PENDING');
/** Estados de una parte de un agregador que tumban toda la respuesta (la oferta no existe o venció, límite de ritmo, entrada inválida); el resto se degrada. */
const PROPAGATED_PART_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 410, 429]);

export interface PublicConfig { minAppVersion: string; envName: string; checkIn: { openHours: number; closeMinutes: number }; testPaymentScenarios: boolean }

/** Lista blanca por endpoint (diseño §2.6): lo que el Gateway devuelva y no esté aquí no sale hacia la app. */
export const endpoint = (raw: unknown): Json => ({ ...pick(asJson(raw), ['iataCode', 'at', 'terminal']) });
const segment = (raw: unknown): Json => { const s = asJson(raw); return { ...pick(s, ['segmentId', 'flightNumber', 'layoverMinutes', 'marketingCarrier', 'operatingCarrier', 'aircraft', 'durationMinutes', 'status']), departure: endpoint(s.departure), arrival: endpoint(s.arrival) }; };
export const money = (raw: unknown): Json => pick(asJson(raw), ['currency', 'total']);
const baggage = (raw: unknown): Json => pick(asJson(raw), ['personalItemIncluded', 'carryOnIncluded', 'checkedBaggageIncluded']);
const pricing = (raw: unknown): Json => {
  const p = asJson(raw);
  return { ...pick(p, ['cabinClass', 'fareBrand', 'availableSeats']), ...(p.baggageAllowance !== undefined ? { baggageAllowance: isObject(p.baggageAllowance) ? baggage(p.baggageAllowance) : p.baggageAllowance } : {}),
    fareRules: pick(asJson(p.fareRules), ['isRefundable', 'isChangeable']),
    ...(p.extraCheckedBaggagePrice !== undefined && p.extraCheckedBaggagePrice !== null ? { extraCheckedBaggagePrice: money(p.extraCheckedBaggagePrice) } : {}),
    ...(Array.isArray(p.pricePerPassengerType) ? { pricePerPassengerType: asList(p.pricePerPassengerType).map((entry) => ({ ...pick(entry, ['passengerType']), price: money(entry.price) })) } : {}) };
};
const itinerary = (raw: unknown): Json => { const i = asJson(raw); return { ...pick(i, ['itineraryId', 'totalDurationMinutes', 'stopsCount']), segments: asList(i.segments).map(segment), pricingOptions: asList(i.pricingOptions).map(pricing) }; };
export const offerView = (raw: unknown): Json => { const o = asJson(raw); return { ...pick(o, ['offerId']), grandTotal: money(o.grandTotal), airline: pick(asJson(o.airline), ['code', 'name']), itineraries: asList(o.itineraries).map(itinerary) }; };
const statusEndpoint = (raw: unknown): Json => pick(asJson(raw), ['iataCode', 'terminal', 'gate', 'scheduledAt', 'estimatedAt', 'actualAt']);
export const statusView = (raw: unknown): Json => { const s = asJson(raw); return { ...pick(s, ['flightNumber', 'date', 'marketingCarrier', 'operatingCarrier', 'aircraft', 'status', 'delayMinutes', 'updatedAt']), departure: statusEndpoint(s.departure), arrival: statusEndpoint(s.arrival) }; };

/** Casos de uso de M1 (E01, E02, E03, E05, E06, E24). Sin Nest ni HTTP: el controlador solo traduce. */
export class MobileService {
  constructor(private readonly gateway: GatewayClient, private readonly config: PublicConfig, private readonly clock: Clock, private readonly deepHealthTimeoutMs: number) {}

  /** E01. Con `deep` despierta el Gateway; sin `deep` no lo llama (el BFF está vivo). */
  async health(ctx: RequestContext, deep: boolean): Promise<Json> {
    if (!deep) return { bff: 'UP' };
    return { bff: 'UP', gateway: await this.gateway.deepHealth(ctx, this.deepHealthTimeoutMs) };
  }
  /** E02. Sin llamadas al Gateway. */
  publicConfig(): PublicConfig { return this.config; }

  /** E25. Aeropuertos que ofrece el buscador: la MISMA tabla que la web (`@flight-platform/format`), con su zona horaria para la fecha mínima. Sin llamadas al Gateway. */
  airports(): { airports: Array<{ iata: string; city: string; name: string; country: string; zone: string }> } {
    return { airports: AIRPORTS.map(({ iata, city, name, country, zone }) => ({ iata, city, name, country, zone })) };
  }

  /** E03. Exige `X-Device-Fingerprint`; la respuesta se construye con lista blanca. */
  async search(ctx: RequestContext, body: unknown): Promise<Json> {
    const input = check(searchInput, body);
    assertSearchRules(input.itineraries, input.passengers, new Date(this.clock.now()));
    if (!ctx.fingerprint) throw validationFailed([{ path: 'X-Device-Fingerprint', passengerIndex: null, passengerId: null, field: 'X-Device-Fingerprint', uiField: 'X-Device-Fingerprint', itemIndex: null, reason: 'REQUIRED' }]);
    const response = await this.gateway.read(ctx, { method: 'POST', path: `${V2}/search`, body: { itineraries: input.itineraries, passengers: input.passengers }, accept: [200], validate: validSearchBody });
    const raw = asJson(response.body); const offers = asList(raw.offers).map(offerView);
    assertSearchIdentity(offers, input.itineraries);
    return { totalOffers: typeof raw.totalOffers === 'number' ? raw.totalOffers : offers.length, offers };
  }

  /** E05. Público; el controlador pone `Cache-Control: public, max-age=30`. */
  async flightStatus(ctx: RequestContext, number: string, date: string | undefined): Promise<Json> {
    const parsedNumber = check(flightNumber, number); const parsedDate = check(flightDate, date);
    const response = await this.gateway.read(ctx, { method: 'GET', path: `${V2}/flights/${parsedNumber}/status`, query: { date: parsedDate }, accept: [200, 404], validate: validStatusBody });
    if (response.status === 404) throw notFound();
    const view = statusView(response.body); assertStatusIdentity(view, parsedNumber, parsedDate);
    return view;
  }

  /** E06. Solo lo que viene del JWT ya validado: nunca el rol de administración ni el correo. */
  me(ctx: RequestContext): Json {
    const viewer = ctx.viewer; if (!viewer) throw new Error('me() requiere sesión');
    return { userId: viewer.userId, emailVerified: viewer.emailVerified, name: viewer.name };
  }

  /** E04 (agregador): un mapa por tramo, en paralelo (≤ 6 llamadas). Una parte fallida queda sin `seatMap` y en `degraded` (la compra NO exige asiento); que la oferta no exista o venza (404/410) tumba la respuesta. */
  async seatMaps(ctx: RequestContext, offerId: string, segmentIds: unknown): Promise<Json> {
    const offer = check(offerIdParam, offerId); const ids = check(segmentIdsQuery, segmentIds);
    const results = await Promise.allSettled(ids.map((segmentId) => this.gateway.read(ctx, { method: 'GET', path: `${V2}/offers/${encodeURIComponent(offer)}/seatmap`, query: { segmentId }, accept: [200], validate: validSeatMapBody })));
    const seatMaps: Json[] = []; const degraded: Json[] = [];
    results.forEach((result, index) => {
      const segmentId = ids[index];
      if (result.status === 'fulfilled') {
        const view = seatMapView(result.value.body); if (view.segmentId !== segmentId) throw badGateway('identity:segmentId');
        seatMaps.push({ segmentId, seatMap: view }); return;
      }
      const error: unknown = result.reason;
      if (!(error instanceof PublicError) || PROPAGATED_PART_STATUSES.has(error.httpStatus)) throw error;
      seatMaps.push({ segmentId }); degraded.push({ part: segmentId, code: error.code, retryable: error.retryable });
    });
    return { data: { seatMaps }, degraded };
  }

  /** E08. Con sesión; `Idempotency-Key` obligatoria. La app no envía precios: el servidor los fija y vuelven en `lockedPrice`. */
  async createHold(ctx: RequestContext, key: unknown, body: unknown): Promise<Json> {
    const input = check(holdInput, body); const idempotencyKey = this.requireKey(key);
    const request = { offerId: input.offerId, itinerarySelections: input.selections, passengersBreakdown: input.passengers, ...(input.seats?.length ? { assignedSeats: input.seats } : {}) };
    const response = await this.gateway.effect(ctx, { method: 'POST', path: `${V2}/offers/hold`, body: request, auth: true, idempotencyKey, accept: [200, 201], validate: validHoldBody });
    return holdView(response.body);
  }

  /** E09: para reanudar tras matar el proceso y para saber si la compra se aplicó (`CONSUMED`). */
  async getHold(ctx: RequestContext, holdId: string): Promise<Json> {
    const id = check(holdIdParam, holdId);
    const response = await this.gateway.read(ctx, { method: 'GET', path: `${V2}/offers/hold/${id}`, auth: true, accept: [200], validate: validHoldStatusBody });
    const view = holdStatusView(response.body);
    if (view.holdId !== undefined && String(view.holdId).toLowerCase() !== id.toLowerCase()) throw badGateway('identity:holdId');
    return { ...view, holdId: id };
  }

  /** E10: liberar (idempotente en el Gateway: un hold ya liberado o vencido responde 204). */
  async releaseHold(ctx: RequestContext, holdId: string): Promise<Json> {
    const id = check(holdIdParam, holdId);
    await this.gateway.effect(ctx, { method: 'DELETE', path: `${V2}/offers/hold/${id}`, auth: true, accept: [204] });
    return { holdId: id, released: true };
  }

  /** E11. Con sesión; `Idempotency-Key` obligatoria. Nunca acepta importes; la referencia de pago la arma el BFF. 201 → completada, 202 → pendiente. */
  async createBooking(ctx: RequestContext, key: unknown, body: unknown): Promise<Json> {
    const input = check(createBookingInput, body); const idempotencyKey = this.requireKey(key);
    if (input.paymentScenario !== undefined && !this.config.testPaymentScenarios) throw validationFailed([{ path: 'paymentScenario', passengerIndex: null, passengerId: null, field: 'paymentScenario', uiField: 'paymentScenario', itemIndex: null, reason: 'INVALID_FORMAT' }]);
    ctx.passengerIds = input.passengers.map((passenger) => passenger.passengerId);
    const passengers = input.passengers.map((p) => ({ ...p, assignedSeats: p.assignedSeats ?? [], extraBaggage: [] }));
    const request = { holdId: input.holdId, passengers, payment: { paymentReference: paymentReferenceFor(input.paymentScenario ?? 'ok', idempotencyKey) } };
    const response = await this.gateway.effect(ctx, { method: 'POST', path: `${V2}/bookings`, body: request, auth: true, idempotencyKey, accept: [200, 201, 202], validate: validBookingBody });
    const booking = bookingView(response.body);
    // Identidad: es la reserva de ESTA retención y de ESTOS pasajeros.
    if (booking.holdId !== undefined && String(booking.holdId).toLowerCase() !== input.holdId.toLowerCase()) throw badGateway('identity:holdId');
    if (Array.isArray(booking.passengers)) {
      const sent = input.passengers.map((p) => p.passengerId).sort(); const got = (booking.passengers as Json[]).map((p) => p.passengerId).sort();
      if (sent.length !== got.length || sent.some((id, i) => id !== got[i])) throw badGateway('identity:passengers');
    }
    return { outcome: outcomeOf(response.status, booking), booking };
  }

  private requireKey(key: unknown): string {
    const parsed = idempotencyKeyHeader.safeParse(key);
    if (!parsed.success) throw validationFailed([{ path: 'Idempotency-Key', passengerIndex: null, passengerId: null, field: 'Idempotency-Key', uiField: 'Idempotency-Key', itemIndex: null, reason: key === undefined ? 'REQUIRED' : 'INVALID_FORMAT' }]);
    return parsed.data;
  }

  /** E24 (ADR-M0-04). */
  validatePassengers(body: unknown): { valid: boolean; fields: unknown[] } {
    const input = check(validatePassengersInput, body);
    return validatePassengers(input.passengers, input.expected, new Date(this.clock.now()));
  }
}
