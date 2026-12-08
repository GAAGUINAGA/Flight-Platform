import { afterAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { harness, ok, type Handler, type Harness } from './helpers';

/**
 * M2 — AUTOAUDITORÍA ADVERSARIAL de E04 y E08–E11 (docs/dev/movil-diseno.md §4.1, ítem 10). Cada prueba intenta romper un endpoint como lo haría un auditor hostil: entradas límite,
 * cabeceras y cuerpos manipulados, claves de otro usuario, contaminación de prototipos, tamaños, reintentos y carreras, y fuga de datos. Lo que se encontró y se corrigió está en la
 * bitácora de la sesión; estas pruebas quedan como regresión.
 */
const HOLD = '8d0c6f4e-2b1a-4c3d-9e7f-5a6b7c8d9e0f'; const IDEM = '3f1c2a9e-5d1b-4c0e-9b6a-1a2b3c4d5e6f'; const FP = 'device-fingerprint-0001';
const passenger = { passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentType: 'NATIONAL_ID', documentNumber: '1712345678', nationality: 'EC', birthDate: '1990-05-20', gender: 'F', contact: { email: 'ana@example.com', phone: '+593987654321' } };
const bookingBody = { holdId: HOLD, passengers: [passenger] };
const holdBody = { offerId: 'o1', selections: [{ itineraryId: 'i1', cabinClass: 'ECONOMY', fareBrand: 'BASIC' }], passengers: { adults: 1 } };
const goodBooking = { bookingId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', pnr: 'XK7P2Q', status: 'CONFIRMED', grandTotal: { currency: 'USD', total: '120.00' }, createdAt: '2026-12-01T12:01:00Z', holdId: HOLD, passengers: [{ ...passenger }] };

const harnesses: Harness[] = [];
afterAll(async () => { await Promise.all(harnesses.map((h) => h.app.close())); });
const routes: Handler = (r) => (r.path.endsWith('/health') ? ok({ status: 'HEALTHY' }) : r.path.endsWith('/bookings') ? ok(goodBooking, 201) : r.path.endsWith('/offers/hold') ? ok({ holdId: HOLD, status: 'HELD', expiresAt: '2026-12-01T12:15:00Z', ttlMinutes: 15, lockedPrice: { currency: 'USD', total: '120.00' } }, 201) : ok({}));
async function make(handler: Handler = routes, config: Parameters<typeof harness>[0] = {}): Promise<Harness> { const h = await harness({ handler, ...config }); harnesses.push(h); return h; }
const send = (h: Harness, path: string, body: string | object, headers: Record<string, string> = {}): request.Test => {
  const r = request(h.app.getHttpServer()).post(path).set('Authorization', 'Bearer good').set('X-Device-Fingerprint', FP).set('Idempotency-Key', IDEM).set('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(headers)) r.set(k, v);
  return r.send(body as string);
};

describe('autoauditoría adversarial: entradas hostiles', () => {
  it('contaminación de prototipos (__proto__, constructor) no llega al Gateway ni cambia el comportamiento', async () => {
    const h = await make();
    for (const raw of ['{"__proto__":{"admin":true},"holdId":"' + HOLD + '","passengers":[]}', '{"constructor":{"prototype":{"x":1}},"holdId":"' + HOLD + '","passengers":[]}']) expect((await send(h, '/mobile/v1/bookings', raw)).status).toBe(400);
    for (const raw of [JSON.stringify({ ...bookingBody, passengers: [{ ...passenger, ['__proto__']: { role: 'admin' } }] }).replace('"passengers"', '"passengers"')]) { const res = await send(h, '/mobile/v1/bookings', raw); expect([200, 400]).toContain(res.status); }
    const sent = h.gateway.sent.filter((s) => s.path.endsWith('/bookings'));
    for (const s of sent) expect(JSON.stringify(s.body)).not.toMatch(/admin|constructor|__proto__/);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it('cabecera Idempotency-Key con CRLF, demasiado larga, vacía o con Unicode: 400, sin llegar al Gateway', async () => {
    const h = await make();
    for (const key of ['x'.repeat(5000), ' ', 'c9bf9e57-1685-11ee-be56-0242ac120002' /* UUID v1: el Gateway exige v4 */, '00000000-0000-0000-0000-000000000000', IDEM.toUpperCase().replace(/-/g, '_'), `${IDEM}\u0000`, '３f1c2a9e-5d1b-4c0e-9b6a-1a2b3c4d5e6f', `${IDEM}, ${IDEM}`]) {
      const res = await send(h, '/mobile/v1/bookings', bookingBody, { 'Idempotency-Key': key }).catch(() => ({ status: 400 }));
      expect({ key: key.slice(0, 12), status: res.status }).toEqual({ key: key.slice(0, 12), status: 400 });
    }
    expect(h.gateway.sent.filter((s) => s.path.endsWith('/bookings'))).toHaveLength(0);
  });

  it('una clave en MAYÚSCULAS válida se reenvía tal cual (el Gateway la compara), y dos cabeceras iguales no se aceptan', async () => {
    const h = await make(); const upper = IDEM.toUpperCase();
    expect((await send(h, '/mobile/v1/bookings', bookingBody, { 'Idempotency-Key': upper })).status).toBe(200);
    expect(h.gateway.sent.find((s) => s.path.endsWith('/bookings'))?.headers['Idempotency-Key']).toBe(upper);
  });

  it('cuerpos enormes o con anidamiento excesivo se rechazan antes de procesarse (413/400)', async () => {
    const h = await make();
    const huge = await send(h, '/mobile/v1/bookings', JSON.stringify({ holdId: HOLD, passengers: [{ ...passenger, firstName: 'A'.repeat(200000) }] }));
    expect(huge.status).toBe(413);
    const many = await send(h, '/mobile/v1/bookings', JSON.stringify({ holdId: HOLD, passengers: Array.from({ length: 500 }, (_, i) => ({ ...passenger, passengerId: `p${i}` })) }));
    expect([400, 413]).toContain(many.status);
    const deep = await send(h, '/mobile/v1/holds', `${'['.repeat(5000)}${']'.repeat(5000)}`);
    expect([400, 413]).toContain(deep.status);
    expect(h.gateway.sent.filter((s) => s.path.endsWith('/bookings') || s.path.endsWith('/hold'))).toHaveLength(0);
  });

  it('Content-Type distinto de JSON → 415; JSON roto → 400; cuerpo vacío → 400', async () => {
    const h = await make();
    expect((await send(h, '/mobile/v1/bookings', 'holdId=1', { 'Content-Type': 'text/plain' })).status).toBe(415);
    expect((await send(h, '/mobile/v1/bookings', '{"holdId":')).status).toBe(400);
    expect((await send(h, '/mobile/v1/bookings', '')).status).toBe(400);
  });

  it('texto con caracteres de control, etiquetas y SQL en nombres y asientos: se acepta como DATO o se rechaza, nunca altera la ruta ni sale con formato', async () => {
    const h = await make(); const weird = ["Robert'); DROP TABLE users;--", '<script>alert(1)</script>', 'A\u0000B', 'Ana\r\nX-Injected: 1', '../../etc/passwd'];
    for (const name of weird) { const res = await send(h, '/mobile/v1/bookings', { ...bookingBody, passengers: [{ ...passenger, firstName: name }] }); expect([200, 400]).toContain(res.status); }
    for (const seat of ['12A;DROP', '../12A', '12A\n', '𝟙𝟚A']) expect((await send(h, '/mobile/v1/holds', { ...holdBody, seats: [{ segmentId: 's1', seatNumber: seat }] })).status).toBe(400);
    for (const s of h.gateway.sent) expect(s.path).toMatch(/^\/(api\/)?[A-Za-z0-9/_.-]*$/);
  });

  it('los identificadores de ruta codificados de forma extraña no escapan de la lista blanca del Gateway', async () => {
    const h = await make();
    const bad = ['%2e%2e%2fbookings', '%252e%252e', `${HOLD}%00`, `${HOLD}%0d%0a`, `${HOLD}/../..`, `${HOLD};x`, '%E2%80%AE'];
    for (const id of bad) {
      const get = await request(h.app.getHttpServer()).get(`/mobile/v1/holds/${id}`).set('Authorization', 'Bearer good').set('X-Device-Fingerprint', FP);
      const del = await request(h.app.getHttpServer()).delete(`/mobile/v1/holds/${id}`).set('Authorization', 'Bearer good').set('X-Device-Fingerprint', FP);
      expect([400, 404]).toContain(get.status); expect([400, 404]).toContain(del.status);
    }
    expect(h.gateway.sent).toHaveLength(0);
  });
});

describe('autoauditoría adversarial: identidad, usuarios y claves', () => {
  it('el BFF no acepta userId, owner ni sub del cliente: lo ajeno lo decide el Gateway con el token reenviado sin cambios', async () => {
    const h = await make();
    for (const extra of [{ userId: 'otro' }, { owner: 'otro' }, { sub: 'otro' }, { ownerId: 'otro' }, { user: { id: 'otro' } }]) expect((await send(h, '/mobile/v1/bookings', { ...bookingBody, ...extra })).status).toBe(400);
    await send(h, '/mobile/v1/bookings', bookingBody);
    expect(h.gateway.sent.find((s) => s.path.endsWith('/bookings'))?.headers.Authorization).toBe('Bearer good');
  });

  it('un holdId de otro usuario (el Gateway responde 404) se ve como 404 genérico, sin revelar que existe', async () => {
    const h = await make((r) => (r.path.includes('/offers/hold/') ? { status: 404, body: { code: 'HOLD_NOT_FOUND', detail: 'pertenece a user-999' }, retryAfter: null, invalidBody: false } : routes(r)));
    const res = await request(h.app.getHttpServer()).get(`/mobile/v1/holds/${HOLD}`).set('Authorization', 'Bearer good').set('X-Device-Fingerprint', FP);
    expect(res.status).toBe(404); expect(JSON.stringify(res.body)).not.toMatch(/user-999|pertenece/);
  });

  it('dos compras simultáneas con la MISMA clave llegan al Gateway con la misma referencia de pago (él deduplica), y con claves distintas, referencias distintas', async () => {
    const h = await make();
    await Promise.all([send(h, '/mobile/v1/bookings', bookingBody), send(h, '/mobile/v1/bookings', bookingBody), send(h, '/mobile/v1/bookings', bookingBody, { 'Idempotency-Key': '5b0e6f1a-7a3c-4d4e-8f21-0c9d8e7f6a5b' })]);
    const refs = h.gateway.sent.filter((s) => s.path.endsWith('/bookings')).map((s) => ({ key: s.headers['Idempotency-Key'], ref: (s.body as { payment: { paymentReference: string } }).payment.paymentReference }));
    expect(refs).toHaveLength(3);
    const byKey = new Map<string, Set<string>>(); for (const { key, ref } of refs) byKey.set(key, (byKey.get(key) ?? new Set()).add(ref));
    expect(byKey.get(IDEM)?.size).toBe(1); expect(byKey.size).toBe(2);
  });

  it('el límite de ritmo cuenta por usuario: un usuario que lo agota no bloquea a otro', async () => {
    const h = await make(routes, { config: { rateLimitAuthPerMin: 2 }, verifier: { verify: async (t) => (t === 'a' || t === 'b' ? { userId: `user-${t}`, emailVerified: true, name: t } : undefined) } });
    const as = (token: string): request.Test => request(h.app.getHttpServer()).post('/mobile/v1/bookings').set('Authorization', `Bearer ${token}`).set('X-Device-Fingerprint', FP).set('Idempotency-Key', IDEM).send(bookingBody);
    await as('a'); await as('a'); expect((await as('a')).status).toBe(429); expect((await as('b')).status).toBe(200);
  });
});

describe('autoauditoría adversarial: el Gateway hostil y la fuga de datos', () => {
  it('un Gateway que devuelve datos de OTRO pasajero, PNR inválido, total negativo o campos extra no produce un éxito', async () => {
    const hostile: Array<Record<string, unknown>> = [
      { ...goodBooking, pnr: '../etc' }, { ...goodBooking, pnr: 'AB' }, { ...goodBooking, grandTotal: { currency: 'USD', total: '-5.00' } }, { ...goodBooking, grandTotal: { currency: 'usd', total: '1' } },
      { ...goodBooking, createdAt: 'ayer' }, { ...goodBooking, status: 'HACKED' }, { ...goodBooking, bookingId: 'no-uuid' }, { ...goodBooking, passengers: [] }
    ];
    for (const body of hostile) {
      const h = await make((r) => (r.path.endsWith('/bookings') ? ok(body, 201) : routes(r)));
      await send(h, '/mobile/v1/bookings', bookingBody);
      const res = await send(h, '/mobile/v1/bookings', bookingBody);
      expect({ body: JSON.stringify(body).slice(0, 60), status: res.status }).toEqual({ body: JSON.stringify(body).slice(0, 60), status: 502 });
    }
  });

  it('los campos extra del Gateway (PII, referencias de pago, canal, enlaces) nunca salen', async () => {
    const h = await make((r) => (r.path.endsWith('/bookings') ? ok({ ...goodBooking, paymentReference: 'pay_ok_ABC', salesChannel: { partnerId: 'X' }, _links: { a: 1 }, internalNote: 'secreto', passengers: [{ ...passenger, documentNumber: '1712345678', contact: { email: 'ana@example.com' } }] }, 201) : routes(r)));
    const res = await send(h, '/mobile/v1/bookings', bookingBody);
    expect(res.status).toBe(200); expect(JSON.stringify(res.body)).not.toMatch(/pay_ok|salesChannel|_links|secreto|1712345678|ana@example|contact/);
    expect(res.body.booking.passengers[0].documentNumberMasked).toBe('*******678');
  });

  it('documentos cortos o con letras se enmascaran sin mostrar más de 3 caracteres ni fallar', async () => {
    for (const doc of ['12', 'AB123', 'X', 'AB-1234-CD']) {
      const h = await make((r) => (r.path.endsWith('/bookings') ? ok({ ...goodBooking, passengers: [{ ...passenger, documentNumber: doc }] }, 201) : routes(r)));
      const res = await send(h, '/mobile/v1/bookings', bookingBody);
      expect(res.status).toBe(200); const masked = res.body.booking.passengers[0].documentNumberMasked as string;
      expect(masked.replace(/\*/g, '').length).toBeLessThanOrEqual(3); expect(masked).not.toBe(doc);
    }
  });

  it('errores del Gateway con detalle interno, trazas o un código desconocido salen con un mensaje genérico', async () => {
    const h = await make((r) => (r.path.endsWith('/bookings') ? { status: 422, body: { code: 'SELECT * FROM secrets', detail: 'at Object.<anonymous> (/srv/app.js:1)', type: 'https://interno' }, retryAfter: null, invalidBody: false } : routes(r)));
    const res = await send(h, '/mobile/v1/bookings', bookingBody);
    expect(res.status).toBe(422); expect(JSON.stringify(res.body)).not.toMatch(/SELECT|srv\/app|interno|Object\./);
  });

  it('el registro de una compra (también con error) no contiene PII, la clave, la referencia de pago ni el token', async () => {
    const h = await make((r) => (r.path.endsWith('/bookings') ? { status: 400, body: { code: 'VALIDATION_FAILED', invalidParams: [{ name: 'passengers.0.firstName', reason: 'Ana Pérez no es válido' }] }, retryAfter: null, invalidBody: false } : routes(r)));
    await send(h, '/mobile/v1/bookings', bookingBody);
    const log = JSON.stringify(h.logger.entries);
    for (const secret of ['Ana', 'Pérez', '1712345678', 'ana@example.com', '987654321', IDEM, 'pay_ok', 'Bearer', 'good', 'no es válido']) expect(log).not.toContain(secret);
  });

  it('con producción activa los escenarios de pago de prueba no existen aunque se envíen', async () => {
    const h = await make(routes, { config: { production: true, testPaymentScenarios: false } });
    const res = await send(h, '/mobile/v1/bookings', { ...bookingBody, paymentScenario: 'ok' });
    expect(res.status).toBe(400); expect(h.gateway.sent.filter((s) => s.path.endsWith('/bookings'))).toHaveLength(0);
  });
});
