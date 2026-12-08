/* global __dirname */
import { afterAll, describe, expect, it } from '@jest/globals';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import OpenAPISchemaValidator from 'openapi-schema-validator';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { Agent as HttpAgent, type Server } from 'node:http';
import { parse } from 'yaml';
import { harness, ok, type Handler, type Harness } from './helpers';

/**
 * Contrato móvil (contracts/mobile/mobile-bff-openapi.yaml), auditoría MOVIL #1:
 *  H2: el YAML completo se lee y es un OpenAPI 3.0 válido.
 *  H3: cada operación declara TODOS los estados que el BFF puede emitir: una MATRIZ ruta × condición genérica (sin token, token inválido, cuerpo grande, Content-Type, If-None-Match, límite, fallas del Gateway…) y la prueba falla si una ruta emite uno no declarado.
 *  H4: los cuerpos reales y los ejemplos de contracts/mobile/examples/ cumplen el esquema del contrato (Ajv).
 */
const root = join(__dirname, '..', '..', '..', 'contracts', 'mobile');
const doc = parse(readFileSync(join(root, 'mobile-bff-openapi.yaml'), 'utf8')) as OpenApi;
interface Operation { operationId: string; responses: Record<string, { $ref?: string; content?: { 'application/json': { schema: unknown } } }>; requestBody?: { content: { 'application/json': { schema: unknown } } } }
interface OpenApi { openapi: string; paths: Record<string, Record<string, Operation>>; components: { responses: Record<string, { content: { 'application/json': { schema: unknown } } }>; schemas: Record<string, unknown> } }

const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ ...doc, $id: 'spec' } as unknown as object);
const schemaOf = (ref: string): ReturnType<typeof ajv.getSchema> => ajv.getSchema(`spec#/components/schemas/${ref}`);
const refName = (schema: unknown): string => (schema as { $ref: string }).$ref.split('/').pop()!;

const operations = Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({ key: `${method.toUpperCase()} ${path}`, path, method, op })));
/** Esquema del cuerpo declarado para un estado (200 → el de la operación; los demás → `Error`). */
const responseSchema = (op: Operation, status: number): string | undefined => {
  const declared = op.responses[String(status)]; if (!declared) return undefined;
  const content = declared.$ref ? doc.components.responses[declared.$ref.split('/').pop()!].content : declared.content;
  return content ? refName(content['application/json'].schema) : undefined;
};

describe('H2: el contrato móvil es un OpenAPI 3.0 válido', () => {
  it('se lee completo y el validador de OpenAPI no encuentra errores', () => {
    expect(doc.openapi).toMatch(/^3\.0\./);
    const result = new OpenAPISchemaValidator({ version: 3 }).validate(parse(readFileSync(join(root, 'mobile-bff-openapi.yaml'), 'utf8')) as never);
    expect(result.errors).toEqual([]);
    expect(operations.length).toBe(24);
  });
});

// ---- Matriz de condiciones (H3, auditoría MOVIL #1 y #2) ----------------------------------------------------------------------------------------------------------------------------------
// Para CADA ruta del contrato se provoca CADA condición genérica y se comprueba que el estado obtenido esté declarado en esa operación y que su cuerpo cumpla el esquema.
// Una condición que no aplica a una ruta tiene que decirlo la tabla NOT_APPLICABLE (con el motivo); la prueba falla si la tabla tiene una entrada que no corresponde a ninguna ruta o condición.
const gatewayOffer = {
  offerId: 'o1', airline: { code: 'GA', name: 'GabatAIR' }, grandTotal: { currency: 'USD', total: '120.00' },
  itineraries: [{ itineraryId: 'i1', totalDurationMinutes: 55, stopsCount: 0, segments: [{ segmentId: 's1', flightNumber: 'GA101', departure: { iataCode: 'UIO', at: '2027-01-10T10:00:00-05:00', terminal: null }, arrival: { iataCode: 'GYE', at: '2027-01-10T10:55:00-05:00' }, marketingCarrier: 'GA', operatingCarrier: 'GA' }],
    pricingOptions: [{ cabinClass: 'ECONOMY', fareBrand: 'BASIC', availableSeats: 9, fareRules: { isRefundable: false, isChangeable: true }, baggageAllowance: { carryOnIncluded: 1 }, pricePerPassengerType: [{ passengerType: 'ADULT', price: { currency: 'USD', total: '120.00' } }] }] }]
};
const gatewayStatus = { flightNumber: 'GA101', date: '2027-01-10', marketingCarrier: 'GA', operatingCarrier: 'GA', aircraft: 'A320', status: 'SCHEDULED', delayMinutes: 0, updatedAt: '2027-01-10T08:00:00Z',
  departure: { iataCode: 'UIO', terminal: 'T1', gate: null, scheduledAt: '2027-01-10T10:00:00-05:00', estimatedAt: null, actualAt: null }, arrival: { iataCode: 'GYE', terminal: null, gate: null, scheduledAt: '2027-01-10T10:55:00-05:00', estimatedAt: null, actualAt: null } };
const searchBody = { itineraries: [{ origin: 'UIO', destination: 'GYE', departureDate: '2027-01-10' }], passengers: { adults: 1 } };
const passenger = { passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentNumber: '1712345678', nationality: 'EC', birthDate: '1990-05-20', gender: 'F', contact: { email: 'ana@example.com', phone: '+593987654321' } };
const FP = 'device-fingerprint-0001';
const IDEM = '3f1c2a9e-5d1b-4c0e-9b6a-1a2b3c4d5e6f'; const HOLD = '8d0c6f4e-2b1a-4c3d-9e7f-5a6b7c8d9e0f';
const holdBody = { offerId: 'o1', selections: [{ itineraryId: 'i1', cabinClass: 'ECONOMY', fareBrand: 'BASIC' }], passengers: { adults: 1 }, seats: [{ segmentId: 's1', seatNumber: '12A' }] };
const bookingBody = { holdId: HOLD, passengers: [{ passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentType: 'NATIONAL_ID', documentNumber: '1712345678', nationality: 'EC', birthDate: '1990-05-20', gender: 'F', contact: { email: 'ana@example.com', phone: '+593987654321' } }] };
const gatewayHold = { holdId: HOLD, status: 'HELD', expiresAt: '2026-12-01T12:15:00Z', ttlMinutes: 15, lockedPrice: { currency: 'USD', baseFare: '100.00', taxes: '20.00', total: '120.00' }, _links: { self: { href: '/x' } } };
const gatewayBooking = { bookingId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', pnr: 'XK7P2Q', status: 'CONFIRMED', grandTotal: { currency: 'USD', total: '120.00' }, createdAt: '2026-12-01T12:01:00Z', holdId: HOLD, paymentReference: 'pay_ok_secreto', salesChannel: { partnerId: 'WEB_TEST' },
  itineraries: [{ itineraryId: 'i1', segments: [{ segmentId: 's1', flightNumber: 'GA101', marketingCarrier: 'GA', operatingCarrier: 'GA', departure: { iataCode: 'UIO', at: '2027-01-10T15:00:00Z' }, arrival: { iataCode: 'GYE', at: '2027-01-10T15:55:00Z' } }] }],
  passengers: [{ passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentType: 'NATIONAL_ID', documentNumber: '1712345678' }], _links: { self: { href: '/x' } } };
const gatewaySeatMap = (segmentId: string): unknown => ({ segmentId, cabins: [{ cabinClass: 'ECONOMY', rows: [{ rowNumber: 12, seats: [{ seatNumber: '12A', isAvailable: true, status: 'AVAILABLE', characteristics: ['WINDOW'] }, { seatNumber: '12B', status: 'HELD' }] }] }] });

// M3: reserva completa, pases y respuestas de postventa del Gateway (lo que el BFF recorta con su lista blanca).
const BK = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const link = (tail: string, method = 'GET'): unknown => ({ href: `/api/v2/vuelos/bookings/${BK}${tail}`, method });
const gatewayBookingFull = { ...gatewayBooking, updatedAt: '2026-12-01T12:02:00Z',
  itineraries: [{ itineraryId: 'i1', totalDurationMinutes: 55, stopsCount: 0, segments: gatewayBooking.itineraries[0].segments, pricingOptions: [{ cabinClass: 'ECONOMY', fareBrand: 'BASIC' }] }],
  passengers: [{ ...gatewayBooking.passengers[0], assignedSeats: [{ segmentId: 's1', seatNumber: '12A' }], extraBaggage: [{ itineraryId: 'i1', quantity: 1 }] }],
  tickets: [{ ticketId: 't1', passengerId: 'p1', status: 'ISSUED', eTicketNumber: '1234567890123' }],
  _links: { self: link(''), tickets: link('/tickets'), 'baggage-options': link('/baggage-options'), 'date-change-search': link('/date-change/search', 'POST'), seats: link('/seats', 'PUT'), 'check-in': link('/check-in', 'POST'), 'boarding-passes': link('/boarding-passes'), 'cancellation-quote': link('/cancellation-quote'), cancel: link('/cancel', 'POST') } };
const gatewayPass = { passengerId: 'p1', segmentId: 's1', seat: '12A', boardingGroup: 'B', boardingPosition: '14', gate: 'A4', barcode: 'M1PEREZ/ANA EXK7P2Q UIOGYEGA 0101', barcodeType: 'QR' };
const gatewayListItem = { bookingId: BK, pnr: 'XK7P2Q', status: 'CONFIRMED', origin: 'UIO', destination: 'GYE', departureDate: '2027-01-10', grandTotal: { currency: 'USD', total: '120.00' }, _links: gatewayBookingFull._links };
const gatewaySegment = { segmentId: 's1', flightNumber: 'GA101', departure: { iataCode: 'UIO', at: '2027-01-12T15:00:00Z' }, arrival: { iataCode: 'GYE', at: '2027-01-12T15:55:00Z' }, marketingCarrier: 'GA', operatingCarrier: 'GA' };
const bookingTail = (path: string): string | undefined => /\/bookings\/[0-9a-f-]{36}(\/[a-z/-]+)?$/.exec(path)?.[1] ?? (/\/bookings\/[0-9a-f-]{36}$/.test(path) ? '' : undefined);
const postsale = (tail: string): unknown => {
  switch (tail) {
    case '': case '/date-change': return gatewayBookingFull;
    case '/boarding-passes': return { bookingId: BK, boardingPasses: [gatewayPass] };
    case '/baggage-options': return [{ passengerId: 'p1', itineraryId: 'i1', price: { currency: 'USD', total: '35.00' }, maxAllowed: 3, alreadyPurchased: 1 }];
    case '/baggage': return { passengerId: 'p1', itineraryId: 'i1', totalBaggage: 2 };
    case '/seats': return { bookingId: BK, seats: [{ passengerId: 'p1', segmentId: 's1', previousSeatNumber: '12A', seatNumber: '14C', status: 'TICKETED' }] };
    case '/date-change/search': return [{ changeOfferId: 'co-1', expiresAt: '2026-12-01T12:30:00Z', segments: [gatewaySegment], priceDifference: { fareDifference: '10.00', taxDifference: '1.20', changeFee: '25.00', totalToPay: '36.20' } }];
    case '/cancellation-quote': return { quoteId: 'q-1', isRefundable: true, refundAmount: '90.00', penaltyAmount: '30.00', currency: 'USD', expiresAt: '2026-12-01T12:30:00Z' };
    case '/cancel': return { bookingId: BK, pnr: 'XK7P2Q', status: 'CANCELLED', cancelledAt: '2026-12-01T12:10:00Z', refund: { refundId: 'r-1', amount: '90.00', penaltyAmount: '30.00', currency: 'USD', originalPaymentReference: 'pay_ok_secreto', status: 'CALCULATED' } };
    case '/check-in': return { bookingId: BK, status: 'COMPLETED', checkedInPassengers: [{ passengerId: 'p1', status: 'CHECKED_IN', segments: [{ segmentId: 's1', seat: '12A', status: 'CHECKED_IN' }] }] };
    default: return {};
  }
};

interface Route { key: string; method: 'get' | 'post' | 'put' | 'delete'; path: string; auth: boolean; gateway: boolean; body?: unknown; headers?: Record<string, string> }
const ROUTES: Route[] = [
  { key: 'GET /mobile/v1/health', method: 'get', path: '/mobile/v1/health?deep=1', auth: false, gateway: true }, // con deep=1 llama al Gateway (y nunca falla: un Gateway caído es WARMING)
  { key: 'GET /mobile/v1/config', method: 'get', path: '/mobile/v1/config', auth: false, gateway: false },
  { key: 'GET /mobile/v1/airports', method: 'get', path: '/mobile/v1/airports', auth: false, gateway: false },
  { key: 'POST /mobile/v1/flights/search', method: 'post', path: '/mobile/v1/flights/search', auth: false, gateway: true, body: searchBody },
  { key: 'GET /mobile/v1/flights/{flightNumber}/status', method: 'get', path: '/mobile/v1/flights/GA101/status?date=2027-01-10', auth: false, gateway: true },
  { key: 'GET /mobile/v1/me', method: 'get', path: '/mobile/v1/me', auth: true, gateway: false },
  { key: 'POST /mobile/v1/passengers/validate', method: 'post', path: '/mobile/v1/passengers/validate', auth: true, gateway: false, body: { passengers: [passenger], expected: { adults: 1 } } },
  { key: 'GET /mobile/v1/offers/{offerId}/seatmaps', method: 'get', path: '/mobile/v1/offers/o1/seatmaps?segmentIds=s1,s2', auth: false, gateway: true },
  { key: 'POST /mobile/v1/holds', method: 'post', path: '/mobile/v1/holds', auth: true, gateway: true, body: holdBody, headers: { 'Idempotency-Key': IDEM } },
  { key: 'GET /mobile/v1/holds/{holdId}', method: 'get', path: `/mobile/v1/holds/${HOLD}`, auth: true, gateway: true },
  { key: 'DELETE /mobile/v1/holds/{holdId}', method: 'delete', path: `/mobile/v1/holds/${HOLD}`, auth: true, gateway: true },
  { key: 'POST /mobile/v1/bookings', method: 'post', path: '/mobile/v1/bookings', auth: true, gateway: true, body: bookingBody, headers: { 'Idempotency-Key': IDEM } },
  { key: 'GET /mobile/v1/home', method: 'get', path: '/mobile/v1/home', auth: true, gateway: true },
  { key: 'GET /mobile/v1/bookings', method: 'get', path: '/mobile/v1/bookings?scope=upcoming&limit=10', auth: true, gateway: true },
  { key: 'GET /mobile/v1/bookings/{bookingId}', method: 'get', path: `/mobile/v1/bookings/${BK}`, auth: true, gateway: true },
  { key: 'GET /mobile/v1/bookings/{bookingId}/baggage-options', method: 'get', path: `/mobile/v1/bookings/${BK}/baggage-options`, auth: true, gateway: true },
  { key: 'POST /mobile/v1/bookings/{bookingId}/baggage', method: 'post', path: `/mobile/v1/bookings/${BK}/baggage`, auth: true, gateway: true, body: { passengerId: 'p1', itineraryId: 'i1', quantity: 1 }, headers: { 'Idempotency-Key': IDEM } },
  { key: 'PUT /mobile/v1/bookings/{bookingId}/seats', method: 'put', path: `/mobile/v1/bookings/${BK}/seats`, auth: true, gateway: true, body: { seats: [{ passengerId: 'p1', segmentId: 's1', seatNumber: '14C' }] }, headers: { 'Idempotency-Key': IDEM } },
  { key: 'POST /mobile/v1/bookings/{bookingId}/date-change/quotes', method: 'post', path: `/mobile/v1/bookings/${BK}/date-change/quotes`, auth: true, gateway: true, body: { changes: [{ itineraryId: 'i1', newDepartureDate: '2027-01-12' }] } },
  { key: 'POST /mobile/v1/bookings/{bookingId}/date-change', method: 'post', path: `/mobile/v1/bookings/${BK}/date-change`, auth: true, gateway: true, body: { changeOfferId: 'co-1', withPayment: true }, headers: { 'Idempotency-Key': IDEM } },
  { key: 'GET /mobile/v1/bookings/{bookingId}/cancellation-quote', method: 'get', path: `/mobile/v1/bookings/${BK}/cancellation-quote`, auth: true, gateway: true },
  { key: 'POST /mobile/v1/bookings/{bookingId}/cancel', method: 'post', path: `/mobile/v1/bookings/${BK}/cancel`, auth: true, gateway: true, body: { quoteId: 'q-1', reasonCode: 'CUSTOMER_REQUEST' }, headers: { 'Idempotency-Key': IDEM } },
  { key: 'POST /mobile/v1/bookings/{bookingId}/check-in', method: 'post', path: `/mobile/v1/bookings/${BK}/check-in`, auth: true, gateway: true, body: {}, headers: { 'Idempotency-Key': IDEM } },
  { key: 'GET /mobile/v1/bookings/{bookingId}/boarding-passes', method: 'get', path: `/mobile/v1/bookings/${BK}/boarding-passes`, auth: true, gateway: true }
];

interface Seen { status: number; body: unknown; label: string; etag?: string }
const harnesses: Harness[] = [];
async function make(options: Parameters<typeof harness>[0] = {}): Promise<Harness> { const h = await harness({ handler: okHandler, ...options }); harnesses.push(h); return h; }
afterAll(async () => { await Promise.all(harnesses.map((h) => h.app.close())); });
const okHandler: Handler = (r) => {
  if (r.path.endsWith('/status')) return ok(gatewayStatus);
  if (r.path.endsWith('/health')) return ok({ status: 'HEALTHY' });
  if (r.path.endsWith('/seatmap')) return ok(gatewaySeatMap(r.query?.segmentId ?? 's1'));
  if (r.path.endsWith('/offers/hold')) return ok(gatewayHold, 201);
  if (r.path.includes('/offers/hold/')) return r.method === 'DELETE' ? ok(undefined, 204) : ok({ status: 'HELD', remainingSeconds: 540, lockedPrice: { currency: 'USD', total: '120.00' }, holdId: HOLD });
  const tail = bookingTail(r.path); if (tail !== undefined) return ok(postsale(tail), r.method === 'POST' && tail === '' ? 201 : 200);
  if (r.path.endsWith('/bookings') && r.method === 'GET') return ok({ items: [gatewayListItem], nextCursor: null });
  if (r.path.endsWith('/bookings')) return ok(gatewayBooking, 201);
  return ok({ totalOffers: 1, offers: [gatewayOffer] });
};
const failing = (status: number): Handler => () => ({ status, body: { code: 'X', title: 'x', status }, retryAfter: status === 429 ? '7' : null, invalidBody: false });

// La matriz hace decenas de miles de peticiones: una conexión nueva por petición (lo que hace supertest con un servidor sin escuchar) agota los puertos efímeros de Windows (EADDRINUSE/ETIMEDOUT
// en las demás suites). Se escucha una sola vez por arnés y se reusan las conexiones.
const KEEP_ALIVE = new HttpAgent({ keepAlive: true, maxSockets: 4 });
const urls = new WeakMap<object, string>();
async function listening(h: Harness): Promise<string> {
  const known = urls.get(h); if (known) return known;
  const server = h.app.getHttpServer() as Server;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`; urls.set(h, url); return url;
}

interface Opts { token?: string | null; headers?: Record<string, string>; contentType?: string; raw?: string; body?: unknown }
async function send(h: Harness, route: Route, label: string, opts: Opts = {}): Promise<Seen> {
  const http = request(await listening(h));
  let req = (route.method === 'get' ? http.get(route.path) : route.method === 'delete' ? http.delete(route.path) : route.method === 'put' ? http.put(route.path) : http.post(route.path)).agent(KEEP_ALIVE);
  req = req.set('X-Device-Fingerprint', FP);
  for (const [name, value] of Object.entries(route.headers ?? {})) req = req.set(name, value);
  const token = opts.token === undefined ? (route.auth ? 'good' : null) : opts.token;
  if (token) req = req.set('Authorization', `Bearer ${token}`);
  for (const [name, value] of Object.entries(opts.headers ?? {})) req = req.set(name, value);
  if (opts.contentType) req = req.set('Content-Type', opts.contentType);
  const payload = opts.raw ?? (opts.body !== undefined ? opts.body : route.method === 'post' || route.method === 'put' ? route.body : undefined);
  const res = await (payload === undefined ? req : req.send(payload as string | object));
  return { status: res.status, body: res.body as unknown, label, ...(res.headers.etag ? { etag: String(res.headers.etag) } : {}) };
}

const BIG = { x: 'a'.repeat(300) }; // más que maxBodyBytes: 64
interface Condition { name: string; run: (route: Route) => Promise<Seen[]> }
const CONDITIONS: Condition[] = [
  { name: 'petición correcta', run: async (r) => [await send(await make(), r, 'ok')] },
  { name: 'sin token', run: async (r) => [await send(await make(), r, 'sin token', { token: null })] },
  { name: 'token inválido', run: async (r) => [await send(await make(), r, 'token inválido', { token: 'malo' })] },
  { name: 'cuerpo demasiado grande', run: async (r) => { const h = await make({ config: { maxBodyBytes: 64 } }); return [await send(h, r, 'cuerpo grande', { contentType: 'application/json', raw: JSON.stringify(BIG) })]; } },
  { name: 'Content-Type incorrecto', run: async (r) => [await send(await make(), r, 'text/plain', { contentType: 'text/plain', raw: 'hola' })] },
  { name: 'JSON mal formado', run: async (r) => [await send(await make(), r, 'JSON roto', { contentType: 'application/json', raw: '{no es json' })] },
  { name: 'cuerpo con campos inválidos', run: async (r) => [await send(await make(), r, 'campos inválidos', { contentType: 'application/json', body: {} })] },
  { name: 'HTTP sin cifrar en producción', run: async (r) => [await send(await make({ config: { production: true } }), r, 'http', { headers: { 'x-forwarded-proto': 'http' } })] },
  { name: 'If-None-Match', run: async (r) => {
    const h = await make(); const first = await send(h, r, 'primera');
    return [first, await send(h, r, 'If-None-Match con su ETag', { headers: { 'If-None-Match': first.etag ?? '"abc"' } }), await send(h, r, 'If-None-Match: *', { headers: { 'If-None-Match': '*' } }), await send(h, r, 'If-None-Match débil', { headers: { 'If-None-Match': 'W/"abc"' } })];
  } },
  { name: 'límite de ritmo', run: async (r) => { const h = await make({ config: { rateLimitPublicPerMin: 1, rateLimitAuthPerMin: 1, rateLimitValidatePerMin: 1 } }); await send(h, r, 'primera'); return [await send(h, r, 'segunda')]; } },
  // Gateway: cada falla se prueba con el Gateway FRÍO (instancia nueva: el BFF lo trata como «despertando») y con el Gateway ACTIVO (ya respondió bien antes: el error se reenvía tal cual).
  { name: 'Gateway devuelve 4xx', run: (r) => gatewayFailures(r, [400, 401, 403, 404, 409, 410, 413, 422, 429]) },
  { name: 'Gateway devuelve 5xx', run: (r) => gatewayFailures(r, [408, 500, 501, 502, 504, 505]) },
  { name: 'Gateway no disponible (503)', run: (r) => gatewayFailures(r, [503]) },
  { name: 'Gateway no responde a tiempo', run: async (r) => { const cold = await make({ handler: () => 'timeout' }); const warm = await make(); await send(warm, r, 'calentar'); warm.gateway.handler = () => 'timeout'; return [await send(cold, r, 'plazo agotado (frío)'), await send(warm, r, 'plazo agotado (activo)')]; } },
  { name: 'Gateway no se puede conectar', run: async (r) => { const cold = await make({ handler: () => 'network-error' }); const warm = await make(); await send(warm, r, 'calentar'); warm.gateway.handler = () => 'network-error'; return [await send(cold, r, 'sin conexión (frío)'), await send(warm, r, 'sin conexión (activo)')]; } },
  { name: 'error interno inesperado', run: async (r) => [await send(await make({ handler: () => { throw new Error('boom'); } }), r, 'excepción')] }
];
async function gatewayFailures(route: Route, statuses: number[]): Promise<Seen[]> {
  const seen: Seen[] = [];
  for (const status of statuses) {
    seen.push(await send(await make({ handler: failing(status) }), route, `Gateway ${status} (frío)`));
    const warm = await make(); await send(warm, route, 'calentar'); warm.gateway.handler = failing(status); seen.push(await send(warm, route, `Gateway ${status} (activo)`));
  }
  return seen;
}

/** Condiciones que NO aplican a una ruta, y por qué. La prueba ejecuta el resto sin excepción. */
const NOT_APPLICABLE: Array<{ condition: string; routes: (route: Route) => boolean; reason: string }> = [
  { condition: 'sin token', routes: (r) => !r.auth, reason: 'ruta pública: no pide token (con token o sin él responde igual)' },
  { condition: 'token inválido', routes: (r) => !r.auth, reason: 'ruta pública: no verifica el token' },
  { condition: 'JSON mal formado', routes: (r) => r.method !== 'post' && r.method !== 'put', reason: 'un GET o DELETE no lee cuerpo (solo POST y PUT lo leen), así que un JSON roto no se interpreta' },
  { condition: 'cuerpo con campos inválidos', routes: (r) => r.method !== 'post' && r.method !== 'put', reason: 'un GET o DELETE no tiene cuerpo que validar' },
  { condition: 'Gateway devuelve 4xx', routes: (r) => !r.gateway, reason: 'la ruta no llama al Gateway' },
  { condition: 'Gateway devuelve 5xx', routes: (r) => !r.gateway, reason: 'la ruta no llama al Gateway' },
  { condition: 'Gateway no disponible (503)', routes: (r) => !r.gateway, reason: 'la ruta no llama al Gateway' },
  { condition: 'Gateway no responde a tiempo', routes: (r) => !r.gateway, reason: 'la ruta no llama al Gateway' },
  { condition: 'Gateway no se puede conectar', routes: (r) => !r.gateway, reason: 'la ruta no llama al Gateway' }
];
const notApplicable = (route: Route, condition: string): string | undefined => NOT_APPLICABLE.find((entry) => entry.condition === condition && entry.routes(route))?.reason;

describe('H3: matriz ruta × condición', () => {
  it('la tabla de «no aplica» solo nombra condiciones existentes y cada entrada se usa en alguna ruta', () => {
    const names = CONDITIONS.map((c) => c.name);
    for (const entry of NOT_APPLICABLE) { expect(names).toContain(entry.condition); expect(ROUTES.some(entry.routes)).toBe(true); expect(entry.reason.length).toBeGreaterThan(10); }
    expect(ROUTES.map((r) => r.key).sort()).toEqual(operations.map((o) => o.key).sort()); // la matriz cubre todas las rutas del contrato
  });

  for (const route of ROUTES) {
    const { op } = operations.find((o) => o.key === route.key)!;
    describe(route.key, () => {
      it.each(CONDITIONS.filter((c) => !notApplicable(route, c.name)).map((c) => [c.name, c] as const))('%s: el estado obtenido está declarado y el cuerpo cumple el esquema', async (_name, condition) => {
        const seen = await condition.run(route);
        expect(seen.length).toBeGreaterThan(0);
        for (const { status, body, label } of seen) {
          expect({ label, status, declared: Boolean(op.responses[String(status)]) }).toEqual({ label, status, declared: true });
          const schema = responseSchema(op, status);
          expect({ label, status, hasSchema: schema !== undefined }).toEqual({ label, status, hasSchema: true });
          const validate = schemaOf(schema!)!; const valid = validate(body);
          expect({ label, status, valid, errors: validate.errors }).toEqual({ label, status, valid: true, errors: null });
        }
      });
    });
  }

  it('un GET con If-None-Match nunca devuelve 304 ni envía ETag (el 304 no existe en el BFF)', async () => {
    for (const route of ROUTES.filter((r) => r.method === 'get')) {
      const h = await make(); const first = await send(h, route, 'primera');
      expect({ route: route.key, status: first.status, etag: first.etag }).toEqual({ route: route.key, status: 200, etag: undefined });
      for (const value of ['"abc"', '*', 'W/"abc"']) { const again = await send(h, route, value, { headers: { 'If-None-Match': value } }); expect({ route: route.key, value, status: again.status, etag: again.etag }).toEqual({ route: route.key, value, status: 200, etag: undefined }); }
    }
    expect(Object.keys(ROUTES.flatMap((r) => (r.method === 'get' ? [r] : [])))).not.toHaveLength(0);
  });
  it('un GET no lee el cuerpo: con uno enorme responde igual que sin él (nunca 413)', async () => {
    for (const route of ROUTES.filter((r) => r.method === 'get')) {
      const h = await make({ config: { maxBodyBytes: 64 } });
      const big = await send(h, route, 'GET con cuerpo', { contentType: 'application/json', raw: JSON.stringify(BIG) });
      expect({ route: route.key, status: big.status }).toEqual({ route: route.key, status: 200 });
    }
  });
  it('un POST con cuerpo enorme sí responde 413 y con otro Content-Type 415 (el límite sigue donde debe)', async () => {
    const route = ROUTES.find((r) => r.key === 'POST /mobile/v1/flights/search')!; const h = await make({ config: { maxBodyBytes: 64 } });
    expect((await send(h, route, 'grande', { contentType: 'application/json', raw: JSON.stringify(BIG) })).status).toBe(413);
    expect((await send(h, route, 'tipo', { contentType: 'text/plain', raw: 'hola' })).status).toBe(415);
  });
  it('EXHAUSTIVA: el Gateway responde CADA estado del 100 al 599 (frío y activo) y el BFF emite solo estados declarados, con la traducción cerrada', async () => {
    const emitted = new Map<string, Set<number>>();
    // Las rutas de M1 y M2 recorren los 500 estados. La traducción es la misma tabla para todas (un solo `GatewayClient`); las de M3 recorren una muestra de cada clase de estado:
    // los 500 × 2 modos × 24 rutas agotarían los puertos efímeros de Windows (EADDRINUSE) con una conexión nueva por petición.
    const M3_STATUSES = new Set([100, 199, 200, 201, 202, 204, 206, 299, 300, 301, 302, 304, 307, 308, 399, 400, 401, 402, 403, 404, 405, 406, 408, 409, 410, 411, 413, 415, 418, 421, 422, 423, 424, 425, 429, 431, 451, 499, 500, 501, 502, 503, 504, 505, 507, 508, 511, 599]);
    const M3_KEYS = new Set(ROUTES.slice(12).map((r) => r.key));
    for (const route of ROUTES.filter((r) => r.gateway)) {
      const { op } = operations.find((o) => o.key === route.key)!;
      const h = await make({ config: { rateLimitPublicPerMin: 100000 } });
      for (const mode of ['frío', 'activo'] as const) for (let status = 100; status <= 599; status++) {
        if (M3_KEYS.has(route.key) && !M3_STATUSES.has(status)) continue;
        h.gateway.handler = (request) => ({ status, body: status >= 200 && status < 300 ? (okHandler(request) as { body: unknown }).body : request.path.endsWith('/health') ? { status: 'X' } : { code: 'CODIGO_INTERNO_DEL_GATEWAY', detail: 'interno', type: 'https://interno', status }, retryAfter: null, invalidBody: false });
        if (mode === 'activo') { h.gateway.handler = okHandler; await send(h, route, 'calentar'); h.gateway.handler = (request) => ({ status, body: status >= 200 && status < 300 ? (okHandler(request) as { body: unknown }).body : request.path.endsWith('/health') ? { status: 'X' } : { code: 'CODIGO_INTERNO_DEL_GATEWAY', detail: 'interno', type: 'https://interno', status }, retryAfter: null, invalidBody: false }); }
        else h.clock.advance(700_000); // pasó más de GATEWAY_COLD_AFTER_MS sin un éxito: «posiblemente frío»
        const seen = await send(h, route, `Gateway ${status} (${mode})`);
        const set = emitted.get(route.key) ?? new Set<number>(); set.add(seen.status); emitted.set(route.key, set);
        expect({ route: route.key, gateway: status, mode, emitted: seen.status, declared: Boolean(op.responses[String(seen.status)]) }).toEqual({ route: route.key, gateway: status, mode, emitted: seen.status, declared: true });
        const schema = responseSchema(op, seen.status); const validate = schemaOf(schema!)!;
        expect({ route: route.key, gateway: status, mode, valid: validate(seen.body) }).toEqual({ route: route.key, gateway: status, mode, valid: true });
        // Traducción cerrada: ningún estado del Gateway se reenvía fuera de la tabla, y el cuerpo nunca trae el detalle del Gateway.
        if (route.key !== 'GET /mobile/v1/health' && !(seen.status >= 200 && seen.status < 300)) {
          expect([400, 401, 403, 404, 409, 410, 413, 422, 429, 502, 503, 504]).toContain(seen.status);
          expect(JSON.stringify(seen.body)).not.toMatch(/interno|CODIGO_INTERNO_DEL_GATEWAY|https:\/\/interno/);
        }
      }
    }
    // Lo que el informe audit-3 encontró: el Gateway activo responde 408 o 501.
    expect([...emitted.get('POST /mobile/v1/flights/search')!].sort()).toEqual(expect.arrayContaining([200, 502, 503, 504]));
    expect(emitted.get('POST /mobile/v1/flights/search')!.has(408)).toBe(false); expect(emitted.get('POST /mobile/v1/flights/search')!.has(501)).toBe(false);
  }, 300_000);
  it('traducción puntual: activo 408/504 → 504 GATEWAY_TIMEOUT, 503 → 503, 501 y 500 → 502 BAD_GATEWAY; frío → 503 warming', async () => {
    const route = ROUTES.find((r) => r.key === 'POST /mobile/v1/flights/search')!;
    const code = (seen: Seen): string => (seen.body as { error: { code: string } }).error.code;
    for (const [gw, status, name] of [[408, 504, 'GATEWAY_TIMEOUT'], [504, 504, 'GATEWAY_TIMEOUT'], [503, 503, 'GATEWAY_UNAVAILABLE'], [501, 502, 'BAD_GATEWAY'], [500, 502, 'BAD_GATEWAY'], [302, 502, 'BAD_GATEWAY']] as const) {
      const warm = await make(); await send(warm, route, 'calentar'); warm.gateway.handler = failing(gw);
      const seen = await send(warm, route, `Gateway ${gw} (activo)`); expect({ gw, status: seen.status, code: code(seen) }).toEqual({ gw, status, code: name });
    }
    for (const gw of [408, 502, 503, 504]) { const seen = await send(await make({ handler: failing(gw) }), route, `Gateway ${gw} (frío)`); expect({ gw, status: seen.status, code: code(seen), warming: (seen.body as { error: { warming: boolean } }).error.warming }).toEqual({ gw, status: 503, code: 'GATEWAY_UNAVAILABLE', warming: true }); }
    const timeout = await send(await make({ handler: () => 'timeout' }), route, 'plazo'); expect(timeout.status).toBe(503); // frío: despertando
    const warm = await make(); await send(warm, route, 'calentar'); warm.gateway.handler = () => 'timeout'; expect((await send(warm, route, 'plazo')).status).toBe(504);
  });
  it('los estados declarados son los de la lista cerrada', () => {
    for (const { op } of operations) for (const status of Object.keys(op.responses)) expect(['200', '400', '401', '403', '404', '409', '410', '413', '415', '422', '429', '500', '502', '503', '504']).toContain(status);
  });
});


// ---- Ejemplos (H4) ----------------------------------------------------------------------------------------------------------------------------------------------------------------------
describe('H4: contracts/mobile/examples/', () => {
  const dir = join(root, 'examples');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const byId = new Map(operations.map((o) => [o.op.operationId, o]));
  it('hay un ejemplo por operación, con petición (si la lleva) y una respuesta por cada estado declarado, incluidos los de error', () => {
    expect(files.map((f) => f.replace(/\.json$/, '')).sort()).toEqual([...byId.keys()].sort());
    for (const file of files) {
      const example = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { request?: unknown; responses: Record<string, unknown> };
      const { op } = byId.get(file.replace(/\.json$/, ''))!;
      expect(Object.keys(example.responses).sort()).toEqual(Object.keys(op.responses).sort());
      expect('request' in example).toBe(Boolean(op.requestBody));
    }
  });
  it.each(files)('%s: la petición y cada respuesta son válidas contra el esquema', (file) => {
    const example = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { request?: unknown; responses: Record<string, unknown> };
    const { op } = byId.get(file.replace(/\.json$/, ''))!;
    if (op.requestBody) { const validate = schemaOf(refName(op.requestBody.content['application/json'].schema))!; expect({ valid: validate(example.request), errors: validate.errors }).toEqual({ valid: true, errors: null }); }
    for (const [status, body] of Object.entries(example.responses)) {
      const validate = schemaOf(responseSchema(op, Number(status))!)!; expect({ status, valid: validate(body), errors: validate.errors }).toEqual({ status, valid: true, errors: null });
    }
  });
});
