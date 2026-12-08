import { badGateway, notFound, validationFailed } from '../domain/errors';
import { GatewayClient } from './gateway-client';
import { validatePassengers } from './passenger-validation';
import type { Clock, RequestContext } from './ports';
import { assertSearchRules } from './search-validation';
import { AIRPORTS } from '../vendor/airports';
import { zoneOf } from '../vendor/airport-zones';
import { check, flightDate, flightNumber, searchInput, validatePassengersInput } from './validation';

type Json = Record<string, unknown>;
const V2 = '/api/v2/vuelos';
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Lo que el BFF exige de un 200 del Gateway (H3.2): campos obligatorios del contrato; si falta alguno es 502, nunca un 200 con datos incompletos. */
export const validSearchBody = (body: unknown): boolean => isObject(body) && Number.isInteger(body.totalOffers) && Array.isArray(body.offers)
  && body.offers.every((offer) => isObject(offer) && typeof offer.offerId === 'string' && Array.isArray(offer.itineraries) && offer.grandTotal !== undefined && offer.grandTotal !== null);
export const validStatusBody = (body: unknown): boolean => isObject(body) && typeof body.flightNumber === 'string' && body.flightNumber !== '' && typeof body.status === 'string' && body.status !== '';
const asJson = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
/** Un elemento que no es un objeto se vuelve `{}` (nunca se descarta en silencio): la validación de salida lo rechaza por sus campos obligatorios. */
const asList = (value: unknown): Json[] => (Array.isArray(value) ? value.map((entry) => asJson(entry)) : []);
const pick = (source: Json, keys: readonly string[]): Json => Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));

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
function assertStatusIdentity(view: Json, number: string, date: string): void {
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

export interface PublicConfig { minAppVersion: string; envName: string; checkIn: { openHours: number; closeMinutes: number }; testPaymentScenarios: boolean }

/** Lista blanca por endpoint (diseño §2.6): lo que el Gateway devuelva y no esté aquí no sale hacia la app. */
const endpoint = (raw: unknown): Json => ({ ...pick(asJson(raw), ['iataCode', 'at', 'terminal']) });
const segment = (raw: unknown): Json => { const s = asJson(raw); return { ...pick(s, ['segmentId', 'flightNumber', 'layoverMinutes', 'marketingCarrier', 'operatingCarrier', 'aircraft', 'durationMinutes', 'status']), departure: endpoint(s.departure), arrival: endpoint(s.arrival) }; };
const money = (raw: unknown): Json => pick(asJson(raw), ['currency', 'total']);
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
const statusView = (raw: unknown): Json => { const s = asJson(raw); return { ...pick(s, ['flightNumber', 'date', 'marketingCarrier', 'operatingCarrier', 'aircraft', 'status', 'delayMinutes', 'updatedAt']), departure: statusEndpoint(s.departure), arrival: statusEndpoint(s.arrival) }; };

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

  /** E24 (ADR-M0-04). */
  validatePassengers(body: unknown): { valid: boolean; fields: unknown[] } {
    const input = check(validatePassengersInput, body);
    return validatePassengers(input.passengers, input.expected, new Date(this.clock.now()));
  }
}
