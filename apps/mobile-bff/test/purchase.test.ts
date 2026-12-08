import { afterAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { contractValidator } from '../src/infrastructure/contract-validator';
import { paymentReferenceFor } from '../src/application/mobile-service';
import { harness, ok, type Handler, type Harness } from './helpers';

/**
 * M2 — la compra (E04, E08–E11): comportamiento de cada endpoint contra un Gateway falso. La matriz de estados, el esquema, el corpus y el adaptador HTTP real
 * se prueban en `openapi-contract`, `corpus` y `purchase-real`; aquí van las reglas de negocio y de seguridad propias de la compra.
 */
const HOLD = '8d0c6f4e-2b1a-4c3d-9e7f-5a6b7c8d9e0f'; const IDEM = '3f1c2a9e-5d1b-4c0e-9b6a-1a2b3c4d5e6f'; const OTHER_IDEM = '5b0e6f1a-7a3c-4d4e-8f21-0c9d8e7f6a5b';
const FP = 'device-fingerprint-0001';
const hold = { holdId: HOLD, status: 'HELD', expiresAt: '2026-12-01T12:15:00Z', ttlMinutes: 15, lockedPrice: { currency: 'USD', baseFare: '100.00', taxes: '20.00', total: '120.00' }, _links: { self: { href: '/interno' } }, secretoInterno: 'X' };
const passenger = { passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentType: 'NATIONAL_ID', documentNumber: '1712345678', nationality: 'EC', birthDate: '1990-05-20', gender: 'F', contact: { email: 'ana@example.com', phone: '+593987654321' } };
const booking = (changes: Record<string, unknown> = {}): Record<string, unknown> => ({ bookingId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', pnr: 'XK7P2Q', status: 'CONFIRMED', grandTotal: { currency: 'USD', total: '120.00' }, createdAt: '2026-12-01T12:01:00Z', holdId: HOLD,
  paymentReference: 'pay_ok_SECRETO', salesChannel: { partnerId: 'WEB_TEST' }, passengers: [{ ...passenger }], itineraries: [{ itineraryId: 'i1', segments: [{ segmentId: 's1', flightNumber: 'GA101', marketingCarrier: 'GA', operatingCarrier: 'GA', departure: { iataCode: 'UIO', at: '2027-01-10T15:00:00Z' }, arrival: { iataCode: 'GYE', at: '2027-01-10T15:55:00Z' } }] }], _links: { self: { href: '/x' } }, ...changes });
const seatMap = (segmentId: string, extra: Record<string, unknown> = {}): unknown => ({ segmentId, ...extra, cabins: [{ cabinClass: 'ECONOMY', rows: [{ rowNumber: 12, seats: [{ seatNumber: '12A', isAvailable: true, status: 'AVAILABLE', characteristics: ['WINDOW'], price: '9.99' }, { seatNumber: '12B', status: 'HELD' }] }] }] });
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) => ({ status, body: { code, detail: 'detalle interno', type: 'https://interno', status, ...extra }, retryAfter: null, invalidBody: false });

const harnesses: Harness[] = [];
afterAll(async () => { await Promise.all(harnesses.map((h) => h.app.close())); });
async function make(handler: Handler, options: Parameters<typeof harness>[0] = {}): Promise<Harness> { const h = await harness({ handler, ...options }); harnesses.push(h); return h; }
const routes: Handler = (r) => {
  if (r.path.endsWith('/health')) return ok({ status: 'HEALTHY' });
  if (r.path.endsWith('/seatmap')) return ok(seatMap(r.query?.segmentId ?? 's1'));
  if (r.path.endsWith('/offers/hold')) return ok(hold, 201);
  if (r.path.includes('/offers/hold/')) return r.method === 'DELETE' ? ok(undefined, 204) : ok({ status: 'HELD', remainingSeconds: 540, lockedPrice: { currency: 'USD', total: '120.00' } });
  if (r.path.endsWith('/bookings')) return ok(booking(), 201);
  return ok({});
};
const auth = (req: request.Test, key: string | null = IDEM): request.Test => { const r = req.set('Authorization', 'Bearer good').set('X-Device-Fingerprint', FP); return key ? r.set('Idempotency-Key', key) : r; };
const holdBody = { offerId: 'o1', selections: [{ itineraryId: 'i1', cabinClass: 'ECONOMY', fareBrand: 'BASIC' }], passengers: { adults: 1 }, seats: [{ segmentId: 's1', seatNumber: '12A' }] };
const bookingBody = { holdId: HOLD, passengers: [passenger] };
const post = (h: Harness, path: string, body: unknown, key: string | null = IDEM): request.Test => auth(request(h.app.getHttpServer()).post(path), key).send(body as object);
const errorOf = (res: { body: unknown }): { code: string; retryAfterSeconds: number | null; fields: Array<Record<string, unknown>>; category: string } => (res.body as { error: { code: string; retryAfterSeconds: number | null; fields: Array<Record<string, unknown>>; category: string } }).error;
const gatewaySent = (h: Harness, suffix: string): typeof h.gateway.sent => h.gateway.sent.filter((s) => s.path.endsWith(suffix));

describe('E04 mapas de asientos (agregador)', () => {
  const get = (h: Harness, ids = 's1,s2'): request.Test => request(h.app.getHttpServer()).get(`/mobile/v1/offers/o1/seatmaps?segmentIds=${ids}`).set('X-Device-Fingerprint', FP);
  it('un mapa por tramo, en paralelo, con lista blanca: sin precios, sin atajos del Gateway y sin sesión', async () => {
    const h = await make(routes); const res = await get(h);
    expect(res.status).toBe(200); expect(res.body.degraded).toEqual([]);
    expect(res.body.data.seatMaps.map((e: { segmentId: string }) => e.segmentId)).toEqual(['s1', 's2']);
    expect(JSON.stringify(res.body)).not.toMatch(/price|isAvailable|9\.99/);
    expect(res.body.data.seatMaps[0].seatMap.cabins[0].rows[0].seats[1]).toEqual({ seatNumber: '12B', status: 'HELD', characteristics: [] });
    expect(gatewaySent(h, '/seatmap')).toHaveLength(2); expect(h.gateway.sent.every((s) => s.headers.Authorization === undefined)).toBe(true);
    expect(res.headers['cache-control']).toBe('no-store');
  });
  it('un tramo caído no tumba la compra: sale sin mapa y en `degraded` (la compra no exige asiento)', async () => {
    const h = await make((r) => (r.query?.segmentId === 's2' ? problem(503, 'X') : routes(r)));
    await get(h, 's1'); // calienta el Gateway: con el Gateway activo un 503 es 503, no «despertando»
    const res = await get(h);
    expect(res.status).toBe(200); expect(res.body.data.seatMaps[0].seatMap).toBeDefined(); expect(res.body.data.seatMaps[1]).toEqual({ segmentId: 's2' });
    expect(res.body.degraded).toEqual([{ part: 's2', code: 'GATEWAY_UNAVAILABLE', retryable: true }]);
  });
  it('si fallan todos los tramos sigue siendo 200 con todo degradado', async () => {
    const h = await make(() => 'timeout'); const res = await get(h);
    expect(res.status).toBe(200); expect(res.body.data.seatMaps).toEqual([{ segmentId: 's1' }, { segmentId: 's2' }]); expect(res.body.degraded).toHaveLength(2);
  });
  it('un mapa a medias (asiento sin estado) es una parte fallida, no un mapa roto', async () => {
    const h = await make((r) => ok({ segmentId: r.query?.segmentId, cabins: [{ cabinClass: 'ECONOMY', rows: [{ rowNumber: 1, seats: [{ seatNumber: '1A' }] }] }] }));
    const res = await get(h, 's1'); expect(res.status).toBe(200); expect(res.body.data.seatMaps).toEqual([{ segmentId: 's1' }]); expect(res.body.degraded[0]).toMatchObject({ part: 's1', code: 'BAD_GATEWAY' });
  });
  it.each([[404, 404], [410, 410], [429, 429]])('que el Gateway responda %i en un tramo tumba toda la respuesta (la oferta no existe o venció)', async (gw, expected) => {
    const h = await make((r) => (r.query?.segmentId === 's2' ? problem(gw, 'OFFER_NO_LONGER_AVAILABLE') : routes(r))); await get(h, 's1');
    expect((await get(h)).status).toBe(expected);
  });
  it('un mapa de otro tramo del pedido es un 502 de identidad', async () => {
    const h = await make(() => ok(seatMap('otro-tramo')));
    await get(h, 's1').catch(() => undefined); const res = await get(h, 's1');
    expect(res.status).toBe(502); expect(h.logger.entries.at(-1)?.contractViolation).toBe('identity:segmentId');
  });
  it.each([['sin ids', ''], ['más de 6', 'a,b,c,d,e,f,g'], ['repetidos', 'a,a'], ['caracteres raros', 'a/../b']])('entrada inválida (%s) → 400 sin llamar al Gateway', async (_n, ids) => {
    const h = await make(routes); const res = await get(h, ids); expect(res.status).toBe(400); expect(h.gateway.sent).toHaveLength(0);
  });
  it('el identificador de la oferta viaja codificado y no puede escapar de la ruta permitida', async () => {
    const h = await make(routes); const res = await request(h.app.getHttpServer()).get('/mobile/v1/offers/..%2Fadmin/seatmaps?segmentIds=s1').set('X-Device-Fingerprint', FP);
    expect(res.status).toBe(400); expect(h.gateway.sent).toHaveLength(0);
  });
});

describe('E08 retención', () => {
  it('exige sesión y la Idempotency-Key (UUID), y NO llama al Gateway sin ellas', async () => {
    const h = await make(routes);
    expect((await request(h.app.getHttpServer()).post('/mobile/v1/holds').set('Idempotency-Key', IDEM).send(holdBody)).status).toBe(401);
    for (const key of [null, 'no-es-uuid', '1234']) { const res = await post(h, '/mobile/v1/holds', holdBody, key); expect({ key, status: res.status, field: errorOf(res).fields[0]?.field }).toEqual({ key, status: 400, field: 'Idempotency-Key' }); }
    expect(h.gateway.sent).toHaveLength(0);
  });
  it('reenvía la clave y el token sin cambiarlos y arma el cuerpo del Gateway (selecciones, desglose y asientos)', async () => {
    const h = await make(routes); const res = await post(h, '/mobile/v1/holds', holdBody);
    expect(res.status).toBe(200); const sent = gatewaySent(h, '/offers/hold')[0];
    expect(sent.headers['Idempotency-Key']).toBe(IDEM); expect(sent.headers.Authorization).toBe('Bearer good'); expect(sent.method).toBe('POST');
    expect(sent.body).toEqual({ offerId: 'o1', itinerarySelections: holdBody.selections, passengersBreakdown: { adults: 1 }, assignedSeats: holdBody.seats });
    expect(res.body).toEqual({ holdId: HOLD, status: 'HELD', expiresAt: '2026-12-01T12:15:00Z', ttlMinutes: 15, lockedPrice: { currency: 'USD', total: '120.00' } });
  });
  it('la app NUNCA envía precios, canal ni TTL: cualquier clave de más es un 400 y nada sale al Gateway', async () => {
    const h = await make(routes);
    for (const extra of [{ amount: '1.00' }, { price: { total: '1' } }, { paymentChannel: 'WEB' }, { provider: 'X' }, { salesChannel: { partnerId: 'X' } }, { ttlMinutes: 30 }, { userId: 'otro' }]) expect({ extra, status: (await post(h, '/mobile/v1/holds', { ...holdBody, ...extra })).status }).toEqual({ extra, status: 400 });
    expect(h.gateway.sent).toHaveLength(0);
  });
  it('con el Gateway posiblemente frío lo despierta primero; si no despierta NO envía la retención (seguro de reintentar)', async () => {
    const h = await make(routes); await post(h, '/mobile/v1/holds', holdBody);
    expect(h.gateway.sent.map((s) => s.path.split('/').slice(-1)[0])).toEqual(['health', 'hold']);
    const cold = await make((r) => (r.path.endsWith('/health') ? 'timeout' : routes(r))); const res = await post(cold, '/mobile/v1/holds', holdBody);
    expect(res.status).toBe(503); expect(res.body.error.warming).toBe(true); expect(gatewaySent(cold, '/offers/hold')).toHaveLength(0);
  });
  it('traduce los errores de negocio con su texto, sin el detalle del Gateway', async () => {
    const h = await make(() => problem(422, 'SEAT_TAKEN')); const res = await post(h, '/mobile/v1/holds', holdBody);
    expect(res.status).toBe(422); expect(errorOf(res).code).toBe('SEAT_TAKEN'); expect(JSON.stringify(res.body)).not.toMatch(/interno/);
  });
  it('un 200 del Gateway (reintento con la misma clave) devuelve la retención original', async () => {
    const h = await make((r) => (r.path.endsWith('/offers/hold') ? ok(hold, 200) : routes(r))); expect((await post(h, '/mobile/v1/holds', holdBody)).status).toBe(200);
  });
});

describe('E09 / E10 estado y liberación', () => {
  it('E09 devuelve el estado con la cuenta regresiva, y la identidad es la de lo pedido', async () => {
    const h = await make(routes); const res = await auth(request(h.app.getHttpServer()).get(`/mobile/v1/holds/${HOLD}`), null);
    expect(res.status).toBe(200); expect(res.body).toEqual({ holdId: HOLD, status: 'HELD', remainingSeconds: 540, lockedPrice: { currency: 'USD', total: '120.00' } });
    const wrong = await make((r) => (r.path.includes('/offers/hold/') ? ok({ holdId: OTHER_IDEM, status: 'HELD', remainingSeconds: 1, lockedPrice: { currency: 'USD', total: '1' } }) : routes(r))); await auth(request(wrong.app.getHttpServer()).get(`/mobile/v1/holds/${HOLD}`), null);
    const res2 = await auth(request(wrong.app.getHttpServer()).get(`/mobile/v1/holds/${HOLD}`), null); expect(res2.status).toBe(502); expect(wrong.logger.entries.at(-1)?.contractViolation).toBe('identity:holdId');
  });
  it('E09 distingue CONSUMED (la compra ya se aplicó)', async () => {
    const h = await make((r) => (r.path.includes('/offers/hold/') ? ok({ status: 'CONSUMED', remainingSeconds: 0, lockedPrice: { currency: 'USD', total: '120.00' } }) : routes(r)));
    expect((await auth(request(h.app.getHttpServer()).get(`/mobile/v1/holds/${HOLD}`), null)).body.status).toBe('CONSUMED');
  });
  it('E09 y E10 exigen sesión y un holdId UUID (no se puede escapar de la ruta)', async () => {
    const h = await make(routes);
    expect((await request(h.app.getHttpServer()).get(`/mobile/v1/holds/${HOLD}`)).status).toBe(401);
    expect((await request(h.app.getHttpServer()).delete(`/mobile/v1/holds/${HOLD}`)).status).toBe(401);
    for (const bad of ['no-uuid', '..%2Fbookings', `${HOLD}%2F..`]) { expect((await auth(request(h.app.getHttpServer()).get(`/mobile/v1/holds/${bad}`), null)).status).toBe(400); expect((await auth(request(h.app.getHttpServer()).delete(`/mobile/v1/holds/${bad}`), null)).status).toBe(400); }
    expect(h.gateway.sent).toHaveLength(0);
  });
  it('E10 libera con DELETE y responde 200 {released: true}; un hold ya consumido es 409 con su código', async () => {
    const h = await make(routes); const res = await auth(request(h.app.getHttpServer()).delete(`/mobile/v1/holds/${HOLD}`), null);
    expect(res.status).toBe(200); expect(res.body).toEqual({ holdId: HOLD, released: true }); expect(gatewaySent(h, HOLD)[0].method).toBe('DELETE');
    const consumed = await make((r) => (r.method === 'DELETE' ? problem(409, 'HOLD_ALREADY_CONSUMED') : routes(r))); const res2 = await auth(request(consumed.app.getHttpServer()).delete(`/mobile/v1/holds/${HOLD}`), null);
    expect(res2.status).toBe(409); expect(errorOf(res2).code).toBe('HOLD_ALREADY_CONSUMED');
  });
});

describe('E11 compra', () => {
  it('arma la referencia de pago DESDE la clave (la misma en cada reintento), nunca la recibe de la app y nunca la devuelve', async () => {
    const h = await make(routes); const a = await post(h, '/mobile/v1/bookings', bookingBody); await post(h, '/mobile/v1/bookings', bookingBody); await post(h, '/mobile/v1/bookings', bookingBody, OTHER_IDEM);
    const refs = gatewaySent(h, '/bookings').map((s) => (s.body as { payment: { paymentReference: string } }).payment.paymentReference);
    expect(refs[0]).toBe(paymentReferenceFor('ok', IDEM)); expect(refs[1]).toBe(refs[0]); expect(refs[2]).not.toBe(refs[0]); expect(refs[0]).toMatch(/^pay_ok_[0-9a-f]{32}$/); expect(refs[0].length).toBeLessThanOrEqual(64);
    expect(JSON.stringify(a.body)).not.toMatch(/paymentReference|pay_ok|SECRETO|salesChannel|WEB_TEST|_links|1712345678/);
  });
  it('envía al Gateway el cuerpo de la reserva con el token y la clave, sin canal ni importes', async () => {
    const h = await make(routes); await post(h, '/mobile/v1/bookings', bookingBody); const sent = gatewaySent(h, '/bookings')[0]; const body = sent.body as Record<string, unknown>;
    expect(sent.headers['Idempotency-Key']).toBe(IDEM); expect(sent.headers.Authorization).toBe('Bearer good');
    expect(Object.keys(body).sort()).toEqual(['holdId', 'passengers', 'payment']); expect(Object.keys(body.payment as object)).toEqual(['paymentReference']);
    expect(JSON.stringify(body)).not.toMatch(/amount|paymentChannel|provider|salesChannel/);
  });
  it.each([['amount', '1.00'], ['paymentReference', 'pay_ok_x'], ['paymentChannel', 'WEB'], ['provider', 'X'], ['salesChannel', { partnerId: 'X' }], ['grandTotal', { currency: 'USD', total: '1' }]])('rechaza la clave «%s»: la app no manda importes, canal ni referencia de pago', async (name, value) => {
    const h = await make(routes); const res = await post(h, '/mobile/v1/bookings', { ...bookingBody, [name]: value }); expect(res.status).toBe(400); expect(h.gateway.sent).toHaveLength(0);
    const nested = await post(h, '/mobile/v1/bookings', { holdId: HOLD, passengers: [{ ...passenger, [name]: value }] }); expect(nested.status).toBe(400);
  });
  it('los escenarios de pago de prueba solo existen con testPaymentScenarios (nunca en producción)', async () => {
    const off = await make(routes); const denied = await post(off, '/mobile/v1/bookings', { ...bookingBody, paymentScenario: 'denied' }); expect(denied.status).toBe(400); expect(errorOf(denied).fields[0].field).toBe('paymentScenario'); expect(off.gateway.sent).toHaveLength(0);
    const on = await make(routes, { config: { testPaymentScenarios: true } }); await post(on, '/mobile/v1/bookings', { ...bookingBody, paymentScenario: 'denied' });
    expect((gatewaySent(on, '/bookings')[0].body as { payment: { paymentReference: string } }).payment.paymentReference).toBe(paymentReferenceFor('denied', IDEM));
  });
  it('201 → COMPLETED, 202 → PENDING y un 200 de reintento según el estado de la reserva', async () => {
    const by = (status: number, state: string): Handler => (r) => (r.path.endsWith('/bookings') ? ok(booking({ status: state }), status) : routes(r));
    for (const [gw, state, outcome] of [[201, 'CONFIRMED', 'COMPLETED'], [202, 'TICKET_ISSUING', 'PENDING'], [200, 'CONFIRMED', 'COMPLETED'], [200, 'TICKET_ISSUING', 'PENDING']] as const) {
      const h = await make(by(gw, state)); const res = await post(h, '/mobile/v1/bookings', bookingBody); expect({ gw, state, status: res.status, outcome: res.body.outcome }).toEqual({ gw, state, status: 200, outcome });
    }
  });
  it('responde con lo que la confirmación muestra: PNR, total, tramos y pasajeros con el documento enmascarado', async () => {
    const h = await make(routes); const res = await post(h, '/mobile/v1/bookings', bookingBody);
    expect(res.body.booking).toMatchObject({ pnr: 'XK7P2Q', status: 'CONFIRMED', grandTotal: { currency: 'USD', total: '120.00' }, holdId: HOLD });
    expect(res.body.booking.passengers).toEqual([{ passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentNumberMasked: '*******678' }]);
    expect(contractValidator.check('POST /mobile/v1/bookings', 200, res.body)).toBeNull();
  });
  it('409 IDEMPOTENCY_KEY_REUSED: CON Retry-After es «en curso» (retryAfterSeconds) y SIN Retry-After es «otros datos» (null)', async () => {
    const inProgress = await make((r) => (r.path.endsWith('/bookings') ? { status: 409, body: { code: 'IDEMPOTENCY_KEY_REUSED' }, retryAfter: '5', invalidBody: false } : routes(r)));
    const a = await post(inProgress, '/mobile/v1/bookings', bookingBody); expect(a.status).toBe(409); expect(errorOf(a)).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', retryAfterSeconds: 5, category: 'CONFLICT' });
    const reused = await make((r) => (r.path.endsWith('/bookings') ? { status: 409, body: { code: 'IDEMPOTENCY_KEY_REUSED' }, retryAfter: null, invalidBody: false } : routes(r)));
    const b = await post(reused, '/mobile/v1/bookings', bookingBody); expect(b.status).toBe(409); expect(errorOf(b)).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', retryAfterSeconds: null });
  });
  it('los `invalidParams` de Reservation llegan en el pasajero y el campo correctos', async () => {
    const two = { ...passenger, passengerId: 'p2' };
    const h = await make((r) => (r.path.endsWith('/bookings') ? problem(400, 'VALIDATION_FAILED', { invalidParams: [{ name: 'passengers.1.documentNumber', reason: 'INVALID_FORMAT' }, { name: 'input.passengers.0.contact.email', reason: 'REQUIRED' }] }) : routes(r)));
    const res = await post(h, '/mobile/v1/bookings', { holdId: HOLD, passengers: [passenger, two] });
    expect(res.status).toBe(400); expect(errorOf(res).fields).toEqual([
      { path: 'passengers.1.documentNumber', passengerIndex: 1, passengerId: 'p2', field: 'documentNumber', uiField: 'documentNumber', itemIndex: null, reason: 'INVALID_FORMAT' },
      { path: 'passengers.0.contact.email', passengerIndex: 0, passengerId: 'p1', field: 'contact.email', uiField: 'email', itemIndex: null, reason: 'REQUIRED' }]);
  });
  it.each([['PASSPORT_REQUIRED_INTERNATIONAL', 422], ['DOCUMENT_EXPIRED', 422], ['PAYMENT_NOT_AUTHORIZED', 422], ['AMOUNT_MISMATCH', 422], ['HOLD_EXPIRED', 410], ['HOLD_ALREADY_CONSUMED', 409], ['PASSENGER_COUNT_MISMATCH', 422], ['INFANT_WITHOUT_ADULT', 422]])('el código de negocio %s se conserva con su texto', async (code, status) => {
    const h = await make((r) => (r.path.endsWith('/bookings') ? problem(status, code) : routes(r))); const res = await post(h, '/mobile/v1/bookings', bookingBody);
    expect(res.status).toBe(status); expect(errorOf(res).code).toBe(code); expect(JSON.stringify(res.body)).not.toMatch(/interno/);
  });
  it('identidad: una reserva de OTRA retención o de OTROS pasajeros es un 502, no un éxito', async () => {
    const otherHold = await make((r) => (r.path.endsWith('/bookings') ? ok(booking({ holdId: OTHER_IDEM }), 201) : routes(r))); await post(otherHold, '/mobile/v1/bookings', bookingBody);
    expect((await post(otherHold, '/mobile/v1/bookings', bookingBody)).status).toBe(502); expect(otherHold.logger.entries.at(-1)?.contractViolation).toBe('identity:holdId');
    const otherPax = await make((r) => (r.path.endsWith('/bookings') ? ok(booking({ passengers: [{ ...passenger, passengerId: 'otro' }] }), 201) : routes(r)));
    expect((await post(otherPax, '/mobile/v1/bookings', bookingBody)).status).toBe(502); expect(otherPax.logger.entries.at(-1)?.contractViolation).toBe('identity:passengers');
  });
  it('un 200 sin los campos obligatorios de la reserva (sin PNR) es 502, nunca una compra a medias', async () => {
    const h = await make((r) => (r.path.endsWith('/bookings') ? ok({ bookingId: 'x', status: 'CONFIRMED' }, 201) : routes(r))); expect((await post(h, '/mobile/v1/bookings', bookingBody)).status).toBe(502);
  });
  it('sin sesión → 401 y el Gateway no se toca; sin Idempotency-Key → 400', async () => {
    const h = await make(routes); expect((await request(h.app.getHttpServer()).post('/mobile/v1/bookings').set('Idempotency-Key', IDEM).send(bookingBody)).status).toBe(401);
    expect((await post(h, '/mobile/v1/bookings', bookingBody, null)).status).toBe(400); expect(h.gateway.sent).toHaveLength(0);
  });
  it('no registra PII: ni nombres, ni documento, ni correo, ni teléfono, ni la clave, ni la referencia de pago', async () => {
    const h = await make(routes); await post(h, '/mobile/v1/bookings', bookingBody); await post(h, '/mobile/v1/bookings', { holdId: HOLD, passengers: [{ ...passenger, documentNumber: '!' }] });
    const log = JSON.stringify(h.logger.entries); for (const secret of ['Ana', 'Pérez', '1712345678', 'ana@example.com', '987654321', IDEM, 'pay_ok', 'Bearer', 'good']) expect(log).not.toContain(secret);
  });
  it('el límite de ritmo de la compra es por usuario (sub) y se responde 429 con Retry-After', async () => {
    const h = await make(routes, { config: { rateLimitAuthPerMin: 2 } }); await post(h, '/mobile/v1/bookings', bookingBody); await post(h, '/mobile/v1/bookings', bookingBody);
    const res = await post(h, '/mobile/v1/bookings', bookingBody); expect(res.status).toBe(429); expect(res.headers['retry-after']).toBeDefined();
  });
});

describe('ninguna salida sin validar (backlog de M1: el 502 de reemplazo de guardOutput)', () => {
  it('el 502 de reemplazo cumple ErrorEnvelope y el esquema de su operación', async () => {
    const { guardOutput } = await import('../src/infrastructure/app');
    const sent: Array<{ status: number; body: unknown }> = []; const locals: Record<string, unknown> = { correlationId: 'c-1', operation: 'POST /mobile/v1/bookings' };
    const res = { locals, json: (body: unknown) => { sent.push({ status: 200, body }); return res; }, status: (code: number) => { if (sent.length === 0) pending = code; return res; }, removeHeader: () => res, end: () => { sent.push({ status: pending, body: undefined }); return res; } }; let pending = 200;
    guardOutput(res as never); res.json({ pnr: 'sin validar' });
    expect(sent).toHaveLength(1); expect(sent[0].body).toBeDefined(); expect(contractValidator.checkSchema('ErrorEnvelope', sent[0].body)).toBeNull(); expect(contractValidator.check('POST /mobile/v1/bookings', 502, sent[0].body)).toBeNull();
    expect(locals.contractViolation).toBe('unvalidated-output');
  });
});
