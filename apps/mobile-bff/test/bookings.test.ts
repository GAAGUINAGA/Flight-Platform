import { afterAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { paymentReferenceFor } from '../src/application/mobile-service';
import { harness, ok, type Handler, type Harness } from './helpers';

/**
 * M3 — mis reservas, postventa, check-in y pases (E07, E12–E22): reglas de negocio y de seguridad de cada endpoint contra un Gateway falso. El esquema, la matriz de estados y el
 * corpus se prueban en `openapi-contract` y `corpus`. Aquí: el alcance de la lista, cada parte caída de cada agregador, el aislamiento entre dos usuarios (404), la lista blanca
 * (nunca sale el identificador del reembolso, la referencia del pago ni los enlaces internos), las claves de idempotencia y la referencia de pago derivada de la clave.
 */
const BK = '7c9e6679-7425-40de-944b-e07fc1f90ae7'; const OTHER_BK = '0b8a1c52-6d3e-4f70-9a14-2c5d7e9f1a33';
const IDEM = '3f1c2a9e-5d1b-4c0e-9b6a-1a2b3c4d5e6f'; const FP = 'device-fingerprint-0001';
const link = (id: string, tail: string, method = 'GET'): unknown => ({ href: `https://gateway.interno/api/v2/vuelos/bookings/${id}${tail}`, method });
const LINKS = (id: string): Record<string, unknown> => ({ self: link(id, ''), tickets: link(id, '/tickets'), 'baggage-options': link(id, '/baggage-options'), 'date-change-search': link(id, '/date-change/search', 'POST'), seats: link(id, '/seats', 'PUT'), 'check-in': link(id, '/check-in', 'POST'), 'boarding-passes': link(id, '/boarding-passes'), 'cancellation-quote': link(id, '/cancellation-quote'), cancel: link(id, '/cancel', 'POST') });
const segment = (id: string, n: string, at: string): unknown => ({ segmentId: id, flightNumber: n, marketingCarrier: 'GA', operatingCarrier: 'GA', departure: { iataCode: 'UIO', at }, arrival: { iataCode: 'GYE', at: at.replace('T15', 'T16') } });
const detail = (id = BK, changes: Record<string, unknown> = {}): Record<string, unknown> => ({
  bookingId: id, pnr: 'XK7P2Q', status: 'CONFIRMED', grandTotal: { currency: 'USD', total: '120.00' }, createdAt: '2026-12-01T12:01:00Z', holdId: '8d0c6f4e-2b1a-4c3d-9e7f-5a6b7c8d9e0f',
  paymentReference: 'pay_ok_SECRETO', salesChannel: { partnerId: 'WEB_TEST' },
  itineraries: [{ itineraryId: 'i1', totalDurationMinutes: 55, stopsCount: 0, segments: [segment('s1', 'GA101', '2027-01-10T15:00:00Z')], pricingOptions: [{ cabinClass: 'ECONOMY', fareBrand: 'BASIC', fareRules: { isRefundable: true } }] }],
  passengers: [{ passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentType: 'NATIONAL_ID', documentNumber: '1712345678', nationality: 'EC', birthDate: '1990-05-20', gender: 'F', contact: { email: 'ana@example.com', phone: '+593987654321' }, assignedSeats: [{ segmentId: 's1', seatNumber: '12A' }], extraBaggage: [] }],
  tickets: [{ ticketId: 't1', passengerId: 'p1', status: 'ISSUED', eTicketNumber: '1234567890123' }], _links: LINKS(id), ...changes
});
const item = (id: string, status: string, departureDate: string, origin = 'UIO'): Record<string, unknown> => ({ bookingId: id, pnr: 'XK7P2Q', status, origin, destination: 'GYE', departureDate, grandTotal: { currency: 'USD', total: '120.00' }, _links: LINKS(id) });
const pass = { passengerId: 'p1', segmentId: 's1', seat: '12A', boardingGroup: 'B', boardingPosition: '14', gate: 'A4', barcode: 'M1PEREZ/ANA            EXK7P2Q UIOGYEGA 0101 010Y012A0014 100', barcodeType: 'QR' };
const flight = { flightNumber: 'GA101', date: '2027-01-10', marketingCarrier: 'GA', operatingCarrier: 'GA', aircraft: 'A320', status: 'SCHEDULED', delayMinutes: 0, updatedAt: '2027-01-10T08:00:00Z',
  departure: { iataCode: 'UIO', terminal: 'T1', gate: null, scheduledAt: '2027-01-10T10:00:00-05:00', estimatedAt: null, actualAt: null }, arrival: { iataCode: 'GYE', terminal: null, gate: null, scheduledAt: '2027-01-10T10:55:00-05:00', estimatedAt: null, actualAt: null } };
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) => ({ status, body: { code, detail: 'detalle interno', type: 'https://interno', status, ...extra }, retryAfter: null, invalidBody: false });

const harnesses: Harness[] = [];
afterAll(async () => { await Promise.all(harnesses.map((h) => h.app.close())); });
async function make(handler: Handler, options: Parameters<typeof harness>[0] = {}): Promise<Harness> { const h = await harness({ handler, ...options }); harnesses.push(h); return h; }
const ID = /\/bookings\/([0-9a-f-]{36})(\/[a-z/-]+)?$/;
/** Gateway falso: cada token solo ve SU reserva (como el real: el dueño sale del token y lo ajeno es 404). */
const routes = (overrides: Record<string, Handler> = {}): Handler => (r) => {
  const tail = ID.exec(r.path)?.[2] ?? (ID.test(r.path) ? '' : undefined);
  if (r.path.endsWith('/health')) return ok({ status: 'HEALTHY' });
  if (r.path.endsWith('/status')) return ok(flight);
  const key = `${r.method} ${tail ?? r.path.replace(/^.*\/bookings/, '/bookings')}`;
  if (overrides[key]) return overrides[key](r);
  if (tail !== undefined) {
    const id = ID.exec(r.path)![1];
    if (id !== BK || r.headers.Authorization === 'Bearer other') return problem(404, 'NOT_FOUND');
    switch (tail) {
      case '': case '/date-change': return ok(detail());
      case '/boarding-passes': return ok({ bookingId: BK, boardingPasses: [pass] });
      case '/baggage-options': return ok([{ passengerId: 'p1', itineraryId: 'i1', price: { currency: 'USD', total: '35.00' }, maxAllowed: 3, alreadyPurchased: 1 }]);
      case '/baggage': return ok({ passengerId: 'p1', itineraryId: 'i1', totalBaggage: 2 });
      case '/seats': return ok({ bookingId: BK, seats: [{ passengerId: 'p1', segmentId: 's1', previousSeatNumber: '12A', seatNumber: '14C', status: 'TICKETED' }] });
      case '/date-change/search': return ok([{ changeOfferId: 'co-1', expiresAt: '2026-12-01T12:30:00Z', segments: [segment('s1', 'GA101', '2027-01-12T15:00:00Z')], priceDifference: { fareDifference: '10.00', taxDifference: '1.20', changeFee: '25.00', totalToPay: '36.20' } }]);
      case '/cancellation-quote': return ok({ quoteId: 'q-1', isRefundable: true, refundAmount: '90.00', penaltyAmount: '30.00', currency: 'USD', expiresAt: '2026-12-01T12:30:00Z', interno: 1 });
      case '/cancel': return ok({ bookingId: BK, pnr: 'XK7P2Q', status: 'CANCELLED', cancelledAt: '2026-12-01T12:10:00Z', refund: { refundId: 'r-1', amount: '90.00', penaltyAmount: '30.00', currency: 'USD', originalPaymentReference: 'pay_ok_SECRETO', status: 'CALCULATED' } });
      case '/check-in': return ok({ bookingId: BK, status: 'COMPLETED', checkedInPassengers: [{ passengerId: 'p1', status: 'CHECKED_IN', segments: [{ segmentId: 's1', seat: '12A', status: 'CHECKED_IN' }] }] });
    }
  }
  if (r.path.endsWith('/bookings') && r.method === 'GET') return ok({ items: [item(BK, 'CONFIRMED', '2027-01-10')], nextCursor: null });
  return ok({});
};
const auth = (req: request.Test, token = 'good', key: string | null = null): request.Test => { const x = req.set('Authorization', `Bearer ${token}`).set('X-Device-Fingerprint', FP); return key ? x.set('Idempotency-Key', key) : x; };
const get = (h: Harness, path: string, token = 'good'): request.Test => auth(request(h.app.getHttpServer()).get(path), token);
const post = (h: Harness, path: string, body: unknown = {}, key: string | null = IDEM, token = 'good'): request.Test => auth(request(h.app.getHttpServer()).post(path), token, key).send(body as object);
const put = (h: Harness, path: string, body: unknown, key: string | null = IDEM): request.Test => auth(request(h.app.getHttpServer()).put(path), 'good', key).send(body as object);
const errorOf = (res: { body: unknown }): { code: string; category: string; retryAfterSeconds: number | null } => (res.body as { error: { code: string; category: string; retryAfterSeconds: number | null } }).error;
const sentTo = (h: Harness, suffix: string): typeof h.gateway.sent => h.gateway.sent.filter((s) => s.path.endsWith(suffix));
const warm = async (h: Harness): Promise<void> => { await get(h, '/mobile/v1/bookings'); }; // con el Gateway activo un 5xx es 5xx, no «despertando»

describe('E12 mis viajes: el alcance se traduce a los filtros del contrato v2', () => {
  const list = (items: unknown[], next: string | null = null): Handler => () => ok({ items, nextCursor: next });
  it('cancelled es un filtro del servidor (status=CANCELLED) y el cursor sale sin tocar', async () => {
    const h = await make(routes({ 'GET /bookings': list([item(BK, 'CANCELLED', '2027-01-10')], 'CURSOR-ABC_123') }));
    const res = await get(h, '/mobile/v1/bookings?scope=cancelled&limit=5&cursor=abc.DEF_1');
    expect(res.status).toBe(200); expect(res.body.nextCursor).toBe('CURSOR-ABC_123'); expect(res.body.items).toHaveLength(1);
    const sent = sentTo(h, '/bookings')[0]; expect(sent.query).toEqual({ limit: '5', cursor: 'abc.DEF_1', status: 'CANCELLED' });
  });
  it('upcoming y past se separan por la fecha de salida de HOY (zona del origen) y excluyen lo cancelado', async () => {
    const all = [item('a1111111-1111-4111-8111-111111111111', 'CONFIRMED', '2027-01-10'), item('a2222222-2222-4222-8222-222222222222', 'CONFIRMED', '2026-11-20'), item('a3333333-3333-4333-8333-333333333333', 'CANCELLED', '2027-02-01'), item('a4444444-4444-4444-8444-444444444444', 'FAILED', '2027-02-01')];
    const h = await make(routes({ 'GET /bookings': list(all) }));
    const up = await get(h, '/mobile/v1/bookings?scope=upcoming'); const past = await get(h, '/mobile/v1/bookings?scope=past');
    expect(up.body.items.map((i: { bookingId: string }) => i.bookingId[1])).toEqual(['1']);
    expect(past.body.items.map((i: { bookingId: string }) => i.bookingId[1])).toEqual(['2', '4']);
    expect(sentTo(h, '/bookings')[0].query?.status).toBeUndefined();
  });
  it('lee hasta 3 páginas para llenar la solicitada y devuelve el cursor de la ÚLTIMA leída (no se pierde ni se repite nada)', async () => {
    let page = 0;
    const h = await make(routes({ 'GET /bookings': () => { page += 1; return ok({ items: [item(`b000000${page}-0000-4000-8000-000000000000`, page === 3 ? 'CONFIRMED' : 'CANCELLED', '2027-01-10')], nextCursor: `P${page}` }); } }));
    const res = await get(h, '/mobile/v1/bookings?scope=upcoming&limit=2');
    expect(sentTo(h, '/bookings')).toHaveLength(3); expect(res.body.items).toHaveLength(1); expect(res.body.nextCursor).toBe('P3');
    expect(sentTo(h, '/bookings').map((s) => s.query?.cursor)).toEqual([undefined, 'P1', 'P2']);
  });
  it('el PNR se reenvía como filtro; el límite y el alcance se validan (400 sin llamar al Gateway)', async () => {
    const h = await make(routes());
    await get(h, '/mobile/v1/bookings?pnr=XK7P2Q'); expect(sentTo(h, '/bookings')[0].query?.pnr).toBe('XK7P2Q');
    const before = h.gateway.sent.length;
    for (const bad of ['limit=0', 'limit=21', 'limit=abc', 'scope=todo', 'pnr=a', 'cursor=%20%20', 'extra=1']) { const res = await get(h, `/mobile/v1/bookings?${bad}`); expect({ bad, status: res.status }).toEqual({ bad, status: 400 }); }
    expect(h.gateway.sent.length).toBe(before);
  });
  it('availableActions salen de los enlaces del servidor: solo lo que el servidor ofrece, sin enlaces internos', async () => {
    const limited = { ...item(BK, 'CONFIRMED', '2027-01-10'), _links: { self: link(BK, ''), cancel: link(BK, '/cancel', 'POST') } };
    const h = await make(routes({ 'GET /bookings': list([limited]) })); const res = await get(h, '/mobile/v1/bookings');
    expect(res.body.items[0].availableActions).toEqual(['CANCEL']); expect(JSON.stringify(res.body)).not.toMatch(/interno|_links|href/);
  });
  it('sin sesión 401 y un Gateway caído sale como el error de siempre', async () => {
    const h = await make(routes()); expect((await request(h.app.getHttpServer()).get('/mobile/v1/bookings')).status).toBe(401);
    const down = await make(routes({ 'GET /bookings': () => problem(503, 'X') })); await warm(down); expect([502, 503, 504]).toContain((await get(down, '/mobile/v1/bookings')).status);
  });
});

describe('E13 detalle de la reserva (agregador): lista blanca, aislamiento y cada parte caída', () => {
  it('devuelve la reserva con lista blanca: documento enmascarado, sin referencia de pago, canal ni enlaces; con pases y estado del vuelo', async () => {
    const h = await make(routes()); const res = await get(h, `/mobile/v1/bookings/${BK}`);
    expect(res.status).toBe(200); expect(res.body.degraded).toEqual([]);
    const { booking, passes, flights } = res.body.data;
    expect(booking.passengers[0]).toMatchObject({ firstName: 'Ana', documentNumberMasked: expect.stringMatching(/^\*+678$/), assignedSeats: [{ segmentId: 's1', seatNumber: '12A' }] });
    expect(booking.availableActions).toEqual(['CHECK_IN', 'CHANGE_SEATS', 'ADD_BAGGAGE', 'CHANGE_DATE', 'CANCEL']);
    expect(booking.itineraries[0]).toMatchObject({ cabinClass: 'ECONOMY', fareBrand: 'BASIC' });
    expect(passes).toEqual([pass]); expect(passes[0].barcode).toBe(pass.barcode); expect(flights[0].flightStatus.status).toBe('SCHEDULED');
    expect(JSON.stringify(res.body)).not.toMatch(/SECRETO|salesChannel|paymentReference|1712345678|ana@example|987654321|interno|_links|birthDate/);
    expect(h.gateway.sent.filter((s) => !s.path.endsWith('/health')).length).toBeLessThanOrEqual(6);
  });
  it('AISLAMIENTO con dos usuarios: la reserva de otro dueño es 404, indistinguible de una inexistente, y no se llama a nada más', async () => {
    const h = await make(routes(), { verifier: { verify: async (token) => (token === 'good' || token === 'other' ? { userId: token === 'good' ? 'user-1' : 'user-2', emailVerified: true, name: null } : undefined) } });
    expect((await get(h, `/mobile/v1/bookings/${BK}`)).status).toBe(200);
    h.gateway.sent.length = 0;
    const foreign = await get(h, `/mobile/v1/bookings/${BK}`, 'other'); const missing = await get(h, `/mobile/v1/bookings/${OTHER_BK}`);
    expect(foreign.status).toBe(404); expect(missing.status).toBe(404); const sameError = (res: { body: { error: Record<string, unknown> } }): Record<string, unknown> => ({ ...res.body.error, correlationId: undefined }); expect(sameError(foreign)).toEqual(sameError(missing)); expect(foreign.body.error.message).toBe(missing.body.error.message);
    expect(sentTo(h, '/boarding-passes')).toHaveLength(0); expect(sentTo(h, '/status')).toHaveLength(0);
    for (const tail of ['/baggage-options', '/cancellation-quote', '/boarding-passes']) expect({ tail, status: (await get(h, `/mobile/v1/bookings/${BK}${tail}`, 'other')).status }).toEqual({ tail, status: 404 });
    expect((await post(h, `/mobile/v1/bookings/${BK}/cancel`, { quoteId: 'q-1', reasonCode: 'OTHER' }, IDEM, 'other')).status).toBe(404);
    expect((await post(h, `/mobile/v1/bookings/${BK}/check-in`, {}, IDEM, 'other')).status).toBe(404);
  });
  it('un identificador que no es UUID es 400 sin llamar al Gateway', async () => {
    const h = await make(routes()); const res = await get(h, '/mobile/v1/bookings/no-es-uuid'); expect(res.status).toBe(400); expect(h.gateway.sent).toHaveLength(0);
  });
  it('la respuesta de OTRA reserva es un 502 de identidad (nunca se muestra la de otra)', async () => {
    const h = await make(routes({ 'GET ': () => ok(detail(OTHER_BK)) })); const res = await get(h, `/mobile/v1/bookings/${BK}`);
    expect(res.status).toBe(502); expect(errorOf(res).code).toBe('BAD_GATEWAY'); expect(h.logger.entries.at(-1)?.contractViolation).toBe('identity:bookingId');
  });
  it('PARTE CAÍDA — pases: la reserva se muestra con passes null y degraded (reintentable)', async () => {
    const h = await make(routes({ 'GET /boarding-passes': () => problem(503, 'X') })); await warm(h);
    const res = await get(h, `/mobile/v1/bookings/${BK}`);
    expect(res.status).toBe(200); expect(res.body.data.passes).toBeNull(); expect(res.body.data.booking.pnr).toBe('XK7P2Q'); expect(res.body.data.flights[0].flightStatus).toBeDefined();
    expect(res.body.degraded).toEqual([{ part: 'passes', code: 'GATEWAY_UNAVAILABLE', retryable: true }]);
  });
  it('PARTE CAÍDA — estado del vuelo: cada vuelo sale con su horario y sin estado; degraded lo dice', async () => {
    const h = await make((r) => (r.path.endsWith('/status') ? problem(500, 'X') : routes()(r))); await warm(h);
    const res = await get(h, `/mobile/v1/bookings/${BK}`);
    expect(res.status).toBe(200); expect(res.body.data.flights).toEqual([{ segmentId: 's1' }]); expect(res.body.data.passes).toEqual([pass]);
    expect(res.body.degraded).toEqual([{ part: 'flight:s1', code: 'BAD_GATEWAY', retryable: true }]);
  });
  it('un 404 del estado del vuelo no es una falla (no hay estado para ese vuelo): sin degraded', async () => {
    const h = await make((r) => (r.path.endsWith('/status') ? problem(404, 'FLIGHT_STATUS_NOT_AVAILABLE') : routes()(r)));
    const res = await get(h, `/mobile/v1/bookings/${BK}`); expect(res.status).toBe(200); expect(res.body.degraded).toEqual([]); expect(res.body.data.flights).toEqual([{ segmentId: 's1' }]);
  });
  it('PARTE CAÍDA — todas las opcionales a la vez: sigue siendo 200 con la reserva', async () => {
    const h = await make((r) => (r.path.endsWith('/status') || r.path.endsWith('/boarding-passes') ? 'timeout' : routes()(r))); await warm(h);
    const res = await get(h, `/mobile/v1/bookings/${BK}`); expect(res.status).toBe(200); expect(res.body.degraded.map((d: { part: string }) => d.part).sort()).toEqual(['flight:s1', 'passes']);
  });
  it('PARTE OBLIGATORIA caída: el error de siempre, nunca datos a medias', async () => {
    const h = await make(routes({ 'GET ': () => problem(503, 'X') })); await warm(h); const res = await get(h, `/mobile/v1/bookings/${BK}`);
    expect(res.status).not.toBe(200); expect(res.body.data).toBeUndefined();
  });
  it('«aún no hay pases» (409) no es una falla: passes []', async () => {
    const h = await make(routes({ 'GET /boarding-passes': () => problem(409, 'BOARDING_PASS_NOT_AVAILABLE') })); const res = await get(h, `/mobile/v1/bookings/${BK}`);
    expect(res.status).toBe(200); expect(res.body.data.passes).toEqual([]); expect(res.body.degraded).toEqual([]);
  });
  it('sin el enlace de pases (no emitidos) no se llama al servicio de pases', async () => {
    const h = await make(routes({ 'GET ': () => ok(detail(BK, { _links: { self: link(BK, '') } })) })); const res = await get(h, `/mobile/v1/bookings/${BK}`);
    expect(res.body.data.passes).toEqual([]); expect(sentTo(h, '/boarding-passes')).toHaveLength(0); expect(res.body.data.booking.availableActions).toEqual([]);
  });
  it('un token vencido en una parte opcional tumba la respuesta (no se degrada una sesión inválida)', async () => {
    const h = await make(routes({ 'GET /boarding-passes': () => problem(401, 'UNAUTHORIZED') })); await warm(h);
    expect((await get(h, `/mobile/v1/bookings/${BK}`)).status).toBe(401);
  });
});

describe('E07 inicio (agregador): próximo viaje y reservas activas', () => {
  const B2 = 'c2222222-2222-4222-8222-222222222222'; const B3 = 'c3333333-3333-4333-8333-333333333333';
  const homeRoutes = (extra: Record<string, Handler> = {}): Handler => routes({
    'GET /bookings': () => ok({ items: [item(B3, 'CONFIRMED', '2027-03-01'), item(BK, 'CONFIRMED', '2027-01-10'), item(B2, 'CANCELLED', '2027-01-05'), item('c4444444-4444-4444-8444-444444444444', 'CONFIRMED', '2026-10-01')], nextCursor: null }),
    'GET ': (r) => { const id = ID.exec(r.path)![1]; return ok(detail(id, id === B3 ? { itineraries: [{ itineraryId: 'i2', segments: [segment('s9', 'GA909', '2027-03-01T15:00:00Z')], pricingOptions: [] }] } : {})); },
    ...extra
  });
  it('elige el viaje más próximo, ordena las activas por salida y excluye cancelados y pasados', async () => {
    const h = await make(homeRoutes()); const res = await get(h, '/mobile/v1/home');
    expect(res.status).toBe(200); expect(res.body.degraded).toEqual([]);
    expect(res.body.data.bookings.map((b: { bookingId: string }) => b.bookingId)).toEqual([BK, B3]);
    expect(res.body.data.nextTrip).toMatchObject({ booking: { bookingId: BK }, segmentId: 's1', flightNumber: 'GA101', departure: { iataCode: 'UIO' }, flightStatus: { status: 'SCHEDULED' } });
    expect(h.gateway.sent.filter((s) => !s.path.endsWith('/health')).length).toBeLessThanOrEqual(5);
  });
  it('sin reservas activas: 200 con la lista vacía y sin próximo viaje', async () => {
    const h = await make(routes({ 'GET /bookings': () => ok({ items: [item(B2, 'CANCELLED', '2027-01-05')], nextCursor: null }) })); const res = await get(h, '/mobile/v1/home');
    expect(res.status).toBe(200); expect(res.body.data).toEqual({ bookings: [] }); expect(sentTo(h, '/status')).toHaveLength(0);
  });
  it('PARTE CAÍDA — estado del vuelo: el próximo viaje sale sin estado en vivo y degraded lo dice', async () => {
    const h = await make((r) => (r.path.endsWith('/status') ? problem(500, 'X') : homeRoutes()(r))); await warm(h);
    const res = await get(h, '/mobile/v1/home'); expect(res.status).toBe(200); expect(res.body.data.nextTrip.flightStatus).toBeUndefined(); expect(res.body.data.nextTrip.flightNumber).toBe('GA101');
    expect(res.body.degraded).toEqual([{ part: 'flightStatus', code: 'BAD_GATEWAY', retryable: true }]);
  });
  it('PARTE CAÍDA — detalle de las candidatas: la lista de reservas sale sin hora ni estado; degraded lo dice', async () => {
    const h = await make(homeRoutes({ 'GET ': () => problem(500, 'X') })); await warm(h);
    const res = await get(h, '/mobile/v1/home'); expect(res.status).toBe(200);
    expect(res.body.data.bookings).toHaveLength(2); expect(res.body.data.nextTrip).toEqual({ booking: expect.objectContaining({ bookingId: BK }) });
    expect(res.body.degraded.map((d: { part: string }) => d.part)).toEqual(['bookingDetail', 'bookingDetail', 'bookingDetail'].slice(0, 2));
    expect(sentTo(h, '/status')).toHaveLength(0);
  });
  it('un detalle caído y otro bueno: el viaje sale del bueno', async () => {
    const h = await make(homeRoutes({ 'GET ': (r) => (ID.exec(r.path)![1] === BK ? problem(500, 'X') : ok(detail(B3))) })); await warm(h);
    const res = await get(h, '/mobile/v1/home'); expect(res.body.data.nextTrip.booking.bookingId).toBe(B3); expect(res.body.degraded).toHaveLength(1);
  });
  it('PARTE OBLIGATORIA caída (la lista): el error de siempre', async () => {
    const h = await make(homeRoutes({ 'GET /bookings': () => problem(503, 'X') })); await warm(h); expect((await get(h, '/mobile/v1/home')).status).not.toBe(200);
  });
  it('sin sesión 401', async () => { const h = await make(homeRoutes()); expect((await request(h.app.getHttpServer()).get('/mobile/v1/home')).status).toBe(401); });
});

describe('E14 a E20 postventa: claves, referencia de pago derivada, lista blanca y errores del negocio', () => {
  it('toda escritura exige Idempotency-Key UUID v4 (400 sin llamar al Gateway)', async () => {
    const h = await make(routes());
    const writes: Array<[string, () => request.Test]> = [
      ['baggage', () => post(h, `/mobile/v1/bookings/${BK}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity: 1 }, null)],
      ['seats', () => put(h, `/mobile/v1/bookings/${BK}/seats`, { seats: [{ passengerId: 'p1', segmentId: 's1', seatNumber: '14C' }] }, null)],
      ['date-change', () => post(h, `/mobile/v1/bookings/${BK}/date-change`, { changeOfferId: 'co-1', withPayment: false }, null)],
      ['cancel', () => post(h, `/mobile/v1/bookings/${BK}/cancel`, { quoteId: 'q-1', reasonCode: 'OTHER' }, null)],
      ['check-in', () => post(h, `/mobile/v1/bookings/${BK}/check-in`, {}, null)]
    ];
    for (const [name, run] of writes) { const res = await run(); expect({ name, status: res.status }).toEqual({ name, status: 400 }); }
    for (const [name, run] of [['baggage', (k: string) => post(h, `/mobile/v1/bookings/${BK}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity: 1 }, k)], ['check-in', (k: string) => post(h, `/mobile/v1/bookings/${BK}/check-in`, {}, k)]] as const) {
      for (const bad of ['no-es-uuid', '3f1c2a9e-5d1b-1c0e-9b6a-1a2b3c4d5e6f']) expect({ name, bad, status: (await run(bad)).status }).toEqual({ name, bad, status: 400 });
    }
    expect(h.gateway.sent.filter((s) => !s.path.endsWith('/health'))).toHaveLength(0);
  });
  it('E15 equipaje: la referencia del pago sale de la clave (la misma en cada reintento), nunca de la app, y no vuelve a la app', async () => {
    const h = await make(routes());
    const first = await post(h, `/mobile/v1/bookings/${BK}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity: 1 }); await post(h, `/mobile/v1/bookings/${BK}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity: 1 });
    expect(first.status).toBe(200); expect(first.body).toEqual({ outcome: 'COMPLETED', passengerId: 'p1', itineraryId: 'i1', totalBaggage: 2 });
    const sent = sentTo(h, '/baggage'); expect(sent).toHaveLength(2);
    expect((sent[0].body as { payment: { paymentReference: string } }).payment.paymentReference).toBe(paymentReferenceFor('ok', IDEM)); expect(sent[1].body).toEqual(sent[0].body);
    expect(sent[0].headers['Idempotency-Key']).toBe(IDEM); expect(JSON.stringify(first.body)).not.toContain('pay_');
    for (const bad of [{ payment: { paymentReference: 'x' } }, { amount: 1 }, { price: '1.00' }, { paymentReference: 'x' }]) expect((await post(h, `/mobile/v1/bookings/${BK}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity: 1, ...bad })).status).toBe(400);
    for (const quantity of [0, 4, 1.5, '1']) expect({ quantity, status: (await post(h, `/mobile/v1/bookings/${BK}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity })).status }).toEqual({ quantity, status: 400 });
  });
  it('E15 el 202 del Gateway (en proceso) es PENDING; el límite de maletas es un error del negocio con su texto', async () => {
    const h = await make(routes({ 'POST /baggage': () => ok(undefined, 202) })); const res = await post(h, `/mobile/v1/bookings/${BK}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity: 1 });
    expect(res.body).toEqual({ outcome: 'PENDING', passengerId: 'p1', itineraryId: 'i1' });
    const limit = await make(routes({ 'POST /baggage': () => problem(422, 'BAGGAGE_LIMIT_EXCEEDED') })); const bad = await post(limit, `/mobile/v1/bookings/${BK}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity: 1 });
    expect(bad.status).toBe(422); expect(errorOf(bad).code).toBe('BAGGAGE_LIMIT_EXCEEDED'); expect(bad.body.error.message).toBe('Superaste el máximo de maletas permitido.'); expect(JSON.stringify(bad.body)).not.toMatch(/interno/);
  });
  it('E14 opciones de equipaje con lista blanca', async () => {
    const h = await make(routes()); const res = await get(h, `/mobile/v1/bookings/${BK}/baggage-options`);
    expect(res.body).toEqual({ options: [{ passengerId: 'p1', itineraryId: 'i1', price: { currency: 'USD', total: '35.00' }, maxAllowed: 3, alreadyPurchased: 1 }] });
  });
  it('E16 asientos: PUT atómico con la clave; sin asientos repetidos ni duplicados; el asiento tomado es SEAT_TAKEN', async () => {
    const h = await make(routes()); const body = { seats: [{ passengerId: 'p1', segmentId: 's1', seatNumber: '14C' }] };
    const res = await put(h, `/mobile/v1/bookings/${BK}/seats`, body); expect(res.status).toBe(200); expect(res.body.seats[0]).toMatchObject({ seatNumber: '14C', previousSeatNumber: '12A' });
    expect(sentTo(h, '/seats')[0]).toMatchObject({ method: 'PUT', body, headers: expect.objectContaining({ 'Idempotency-Key': IDEM }) });
    for (const seats of [[], [{ passengerId: 'p1', segmentId: 's1', seatNumber: '14C' }, { passengerId: 'p1', segmentId: 's1', seatNumber: '14D' }], [{ passengerId: 'p1', segmentId: 's1', seatNumber: '14C' }, { passengerId: 'p2', segmentId: 's1', seatNumber: '14C' }], [{ passengerId: 'p1', segmentId: 's1', seatNumber: 'xx' }]]) expect((await put(h, `/mobile/v1/bookings/${BK}/seats`, { seats })).status).toBe(400);
    const taken = await make(routes({ 'PUT /seats': () => problem(409, 'SEAT_TAKEN') })); const conflict = await put(taken, `/mobile/v1/bookings/${BK}/seats`, body); expect(errorOf(conflict).code).toBe('SEAT_TAKEN');
    const late = await make(routes({ 'PUT /seats': () => problem(409, 'CUTOFF_PASSED') })); expect((await put(late, `/mobile/v1/bookings/${BK}/seats`, body)).body.error.message).toBe('Ya pasó el plazo para esta operación.');
  });
  it('E17 cotizar el cambio de fecha: solo lectura (sin clave), con vencimiento y diferencia de precio', async () => {
    const h = await make(routes()); const res = await post(h, `/mobile/v1/bookings/${BK}/date-change/quotes`, { changes: [{ itineraryId: 'i1', newDepartureDate: '2027-01-12' }] }, null);
    expect(res.status).toBe(200); expect(res.body.offers[0]).toMatchObject({ changeOfferId: 'co-1', expiresAt: '2026-12-01T12:30:00Z', priceDifference: { totalToPay: '36.20' } });
    expect(sentTo(h, '/date-change/search')[0].headers['Idempotency-Key']).toBeUndefined();
    for (const changes of [[], [{ itineraryId: 'i1', newDepartureDate: '12/01/2027' }], [{ itineraryId: 'i1', newDepartureDate: '2027-01-12' }, { itineraryId: 'i1', newDepartureDate: '2027-01-13' }]]) expect((await post(h, `/mobile/v1/bookings/${BK}/date-change/quotes`, { changes }, null)).status).toBe(400);
  });
  it('E18 confirmar el cambio: con pago, la referencia sale de la clave; sin pago, no se manda; una oferta vencida es CHANGE_OFFER_EXPIRED (410)', async () => {
    const h = await make(routes());
    const paid = await post(h, `/mobile/v1/bookings/${BK}/date-change`, { changeOfferId: 'co-1', withPayment: true }); const free = await post(h, `/mobile/v1/bookings/${BK}/date-change`, { changeOfferId: 'co-1', withPayment: false });
    expect(paid.status).toBe(200); expect(paid.body.outcome).toBe('COMPLETED'); expect(JSON.stringify(paid.body)).not.toMatch(/pay_|SECRETO|paymentReference/);
    const [a, b] = sentTo(h, '/date-change'); expect(a.body).toEqual({ changeOfferId: 'co-1', payment: { paymentReference: paymentReferenceFor('ok', IDEM) } }); expect(b.body).toEqual({ changeOfferId: 'co-1' }); expect(free.status).toBe(200);
    expect((await post(h, `/mobile/v1/bookings/${BK}/date-change`, { changeOfferId: 'co-1' })).status).toBe(400); // withPayment es obligatorio
    const pending = await make(routes({ 'POST /date-change': () => ok(detail(BK, { status: 'CHANGE_PENDING' }), 202) })); expect((await post(pending, `/mobile/v1/bookings/${BK}/date-change`, { changeOfferId: 'co-1', withPayment: false })).body.outcome).toBe('PENDING');
    const expired = await make(routes({ 'POST /date-change': () => problem(410, 'CHANGE_OFFER_EXPIRED') })); const gone = await post(expired, `/mobile/v1/bookings/${BK}/date-change`, { changeOfferId: 'co-1', withPayment: true });
    expect(gone.status).toBe(410); expect(errorOf(gone)).toMatchObject({ code: 'CHANGE_OFFER_EXPIRED', category: 'GONE' });
  });
  it('E19/E20 cancelación: cotización del servidor; el reembolso sale sin identificador ni referencia del pago; una cotización vencida es QUOTE_EXPIRED (410)', async () => {
    const h = await make(routes()); const quote = await get(h, `/mobile/v1/bookings/${BK}/cancellation-quote`);
    expect(quote.body).toEqual({ quoteId: 'q-1', isRefundable: true, refundAmount: '90.00', penaltyAmount: '30.00', currency: 'USD', expiresAt: '2026-12-01T12:30:00Z' });
    const done = await post(h, `/mobile/v1/bookings/${BK}/cancel`, { quoteId: 'q-1', reasonCode: 'CUSTOMER_REQUEST', reason: 'Cambio de planes' });
    expect(done.status).toBe(200); expect(done.body).toEqual({ bookingId: BK, pnr: 'XK7P2Q', status: 'CANCELLED', cancelledAt: '2026-12-01T12:10:00Z', refund: { amount: '90.00', penaltyAmount: '30.00', currency: 'USD', status: 'CALCULATED' } });
    expect(JSON.stringify(done.body)).not.toMatch(/refundId|originalPayment|SECRETO/);
    expect(sentTo(h, '/cancel')[0].body).toEqual({ quoteId: 'q-1', reasonCode: 'CUSTOMER_REQUEST', reason: 'Cambio de planes' });
    for (const bad of [{ quoteId: 'q-1' }, { quoteId: 'q-1', reasonCode: 'SAGA_COMPENSATION' }, { reasonCode: 'OTHER' }, { quoteId: 'q-1', reasonCode: 'OTHER', reason: 'x'.repeat(201) }, { quoteId: 'q-1', reasonCode: 'OTHER', amount: 1 }]) expect((await post(h, `/mobile/v1/bookings/${BK}/cancel`, bad)).status).toBe(400);
    const stale = await make(routes({ 'POST /cancel': () => problem(410, 'QUOTE_EXPIRED') })); const gone = await post(stale, `/mobile/v1/bookings/${BK}/cancel`, { quoteId: 'q-1', reasonCode: 'OTHER' });
    expect(gone.status).toBe(410); expect(errorOf(gone)).toMatchObject({ code: 'QUOTE_EXPIRED', category: 'GONE' }); expect(gone.body.error.message).toBe('La cotización venció. Solicítala de nuevo.');
    const pending = await make(routes({ 'POST /cancel': () => ok({ bookingId: BK, pnr: 'XK7P2Q', status: 'CANCELLATION_PENDING' }, 202) })); expect((await post(pending, `/mobile/v1/bookings/${BK}/cancel`, { quoteId: 'q-1', reasonCode: 'OTHER' })).body.status).toBe('CANCELLATION_PENDING');
  });
  it('una escritura con el Gateway frío que no despierta NO llega a enviarse (seguro de reintentar con la misma clave)', async () => {
    const h = await make((r) => (r.path.endsWith('/health') ? problem(502, 'X') : routes()(r)));
    const res = await post(h, `/mobile/v1/bookings/${BK}/cancel`, { quoteId: 'q-1', reasonCode: 'OTHER' }); expect(res.status).toBe(503); expect(res.body.error.warming).toBe(true); expect(sentTo(h, '/cancel')).toHaveLength(0);
  });
  it('el 409 de la clave reusada conserva Retry-After (en curso) o no (otros datos)', async () => {
    const busy = await make(routes({ 'POST /cancel': () => ({ status: 409, body: { code: 'IDEMPOTENCY_KEY_REUSED' }, retryAfter: '3', invalidBody: false }) })); await warm(busy);
    expect(errorOf(await post(busy, `/mobile/v1/bookings/${BK}/cancel`, { quoteId: 'q-1', reasonCode: 'OTHER' }))).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', retryAfterSeconds: 3 });
    const other = await make(routes({ 'POST /cancel': () => problem(409, 'IDEMPOTENCY_KEY_REUSED') })); await warm(other);
    expect(errorOf(await post(other, `/mobile/v1/bookings/${BK}/cancel`, { quoteId: 'q-1', reasonCode: 'OTHER' })).retryAfterSeconds).toBeNull();
  });
});

describe('E21/E22 check-in y pases', () => {
  it('E21 hace el check-in con la clave y trae los pases; el código de barras llega EXACTO', async () => {
    const h = await make(routes()); const res = await post(h, `/mobile/v1/bookings/${BK}/check-in`, {});
    expect(res.status).toBe(200); expect(res.body.degraded).toEqual([]); expect(res.body.data.checkIn).toMatchObject({ bookingId: BK, status: 'COMPLETED', passengers: [{ passengerId: 'p1', status: 'CHECKED_IN' }] });
    expect(res.body.data.passes).toEqual([pass]); expect(res.body.data.passes[0].barcode).toBe(pass.barcode);
    expect(sentTo(h, '/check-in')[0].headers['Idempotency-Key']).toBe(IDEM);
  });
  it('PARTE CAÍDA — pases tras el check-in: el check-in NO se repite, passes null y degraded; E22 los trae después', async () => {
    let up = false;
    const h = await make(routes({ 'GET /boarding-passes': () => (up ? ok({ bookingId: BK, boardingPasses: [pass] }) : problem(503, 'X')) })); await warm(h);
    const res = await post(h, `/mobile/v1/bookings/${BK}/check-in`, {});
    expect(res.status).toBe(200); expect(res.body.data.passes).toBeNull(); expect(res.body.data.checkIn.status).toBe('COMPLETED'); expect(res.body.degraded).toEqual([{ part: 'passes', code: 'GATEWAY_UNAVAILABLE', retryable: true }]);
    expect(sentTo(h, '/check-in')).toHaveLength(1);
    up = true; const later = await get(h, `/mobile/v1/bookings/${BK}/boarding-passes`); expect(later.body).toEqual({ passes: [pass] }); expect(sentTo(h, '/check-in')).toHaveLength(1);
  });
  it('PARTE OBLIGATORIA: el check-in fuera de ventana es CHECK_IN_NOT_AVAILABLE y no se piden pases', async () => {
    const h = await make(routes({ 'POST /check-in': () => problem(409, 'CHECK_IN_NOT_AVAILABLE') })); const res = await post(h, `/mobile/v1/bookings/${BK}/check-in`, {});
    expect(res.status).toBe(409); expect(errorOf(res).code).toBe('CHECK_IN_NOT_AVAILABLE'); expect(res.body.error.message).toBe('El check-in no está disponible todavía.'); expect(sentTo(h, '/boarding-passes')).toHaveLength(0);
  });
  it('E22: aún no hay pases es BOARDING_PASS_NOT_AVAILABLE (409); pases de otra reserva son 502', async () => {
    const h = await make(routes({ 'GET /boarding-passes': () => problem(409, 'BOARDING_PASS_NOT_AVAILABLE') })); expect(errorOf(await get(h, `/mobile/v1/bookings/${BK}/boarding-passes`)).code).toBe('BOARDING_PASS_NOT_AVAILABLE');
    const other = await make(routes({ 'GET /boarding-passes': () => ok({ bookingId: OTHER_BK, boardingPasses: [pass] }) })); expect((await get(other, `/mobile/v1/bookings/${BK}/boarding-passes`)).status).toBe(502);
    const broken = await make(routes({ 'GET /boarding-passes': () => ok({ bookingId: BK, boardingPasses: [{ passengerId: 'p1' }] }) })); expect((await get(broken, `/mobile/v1/bookings/${BK}/boarding-passes`)).status).toBe(502);
  });
  it('el código de barras nunca se escribe en el registro del BFF', async () => {
    const h = await make(routes()); await get(h, `/mobile/v1/bookings/${BK}/boarding-passes`); await post(h, `/mobile/v1/bookings/${BK}/check-in`, {});
    expect(JSON.stringify(h.logger.entries)).not.toContain('M1PEREZ'); expect(JSON.stringify(h.logger.entries)).not.toContain('XK7P2Q');
  });
});

describe('auditoría MOVIL #17, H10: los pases exigen bookingId y que coincida con la reserva pedida (E13, E21, E22)', () => {
  const OTHER = '11111111-2222-4333-8444-555555555555';
  const cases: [string, Record<string, unknown> | undefined][] = [['sin bookingId', undefined], ['de otra reserva', { bookingId: OTHER }], ['con un bookingId que no es texto', { bookingId: 7 }]];
  it.each(cases)('E22: la respuesta de pases %s es 502 y no entrega códigos', async (_name, extra) => {
    const h = await make(routes({ 'GET /boarding-passes': () => ok({ ...(extra ?? {}), boardingPasses: [pass] }) })); await warm(h);
    const res = await get(h, `/mobile/v1/bookings/${BK}/boarding-passes`);
    expect(res.status).toBe(502); expect(JSON.stringify(res.body)).not.toContain('M1PEREZ');
  });
  it.each(cases)('E21: con el check-in aplicado, los pases %s dan 502 (no se degradan en silencio) y no se entregan códigos', async (_name, extra) => {
    const h = await make(routes({ 'GET /boarding-passes': () => ok({ ...(extra ?? {}), boardingPasses: [pass] }) })); await warm(h);
    const res = await post(h, `/mobile/v1/bookings/${BK}/check-in`, {});
    expect(res.status).toBe(502); expect(JSON.stringify(res.body)).not.toContain('M1PEREZ');
  });
  it.each(cases)('E13: el detalle con pases %s da 502 y no entrega códigos', async (_name, extra) => {
    const h = await make(routes({ 'GET /boarding-passes': () => ok({ ...(extra ?? {}), boardingPasses: [pass] }) })); await warm(h);
    const res = await get(h, `/mobile/v1/bookings/${BK}`);
    expect(res.status).toBe(502); expect(JSON.stringify(res.body)).not.toContain('M1PEREZ');
  });
  it('con el bookingId correcto (aunque en otra capitalización) todo sigue funcionando', async () => {
    const h = await make(routes({ 'GET /boarding-passes': () => ok({ bookingId: BK.toUpperCase(), boardingPasses: [pass] }) })); await warm(h);
    expect((await get(h, `/mobile/v1/bookings/${BK}/boarding-passes`)).body).toEqual({ passes: [pass] });
  });
});
