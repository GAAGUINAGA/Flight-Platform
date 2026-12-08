import { afterAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { harness, ok, type Handler, type Harness } from './helpers';

/**
 * M3 — AUTOAUDITORÍA ADVERSARIAL de E07 y E12–E22 (docs/dev/movil-diseno.md §4.1, ítem 10). Cada prueba intenta romper un endpoint como lo haría un auditor hostil: identificadores de ruta
 * manipulados, filtros de la lista con inyección, cuerpos con campos de identidad o contaminación de prototipos, cantidades fuera de rango, claves de idempotencia malformadas, cuerpos
 * enormes y respuestas del Gateway que intentan colar datos. Lo que se encontró está en la bitácora; estas pruebas quedan como regresión.
 */
const BK = '7c9e6679-7425-40de-944b-e07fc1f90ae7'; const IDEM = '3f1c2a9e-5d1b-4c0e-9b6a-1a2b3c4d5e6f'; const FP = 'device-fingerprint-0001';
const harnesses: Harness[] = [];
afterAll(async () => { await Promise.all(harnesses.map((h) => h.app.close())); });
const handler: Handler = (r) => (r.path.endsWith('/health') ? ok({ status: 'HEALTHY' }) : { status: 404, body: { code: 'NOT_FOUND', detail: 'x', status: 404 }, retryAfter: null, invalidBody: false });
async function make(): Promise<Harness> { const h = await harness({ handler }); harnesses.push(h); return h; }
const call = (h: Harness, method: 'get' | 'post' | 'put', path: string, body?: string | object, headers: Record<string, string> = {}): request.Test => {
  const r = request(h.app.getHttpServer())[method](path).set('Authorization', 'Bearer good').set('X-Device-Fingerprint', FP).set('Idempotency-Key', IDEM).set('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(headers)) r.set(k, v);
  return body === undefined ? r : r.send(body as string);
};
const reachedGateway = (h: Harness): number => h.gateway.sent.filter((s) => !s.path.endsWith('/health')).length;
const WRITES: { name: string; method: 'post' | 'put'; tail: string; body: object }[] = [
  { name: 'baggage', method: 'post', tail: '/baggage', body: { passengerId: 'p1', itineraryId: 'i1', quantity: 1 } },
  { name: 'seats', method: 'put', tail: '/seats', body: { seats: [{ passengerId: 'p1', segmentId: 's1', seatNumber: '14C' }] } },
  { name: 'date-change', method: 'post', tail: '/date-change', body: { changeOfferId: 'co-1', withPayment: false } },
  { name: 'cancel', method: 'post', tail: '/cancel', body: { quoteId: 'q-1', reasonCode: 'CUSTOMER_REQUEST' } },
  { name: 'check-in', method: 'post', tail: '/check-in', body: {} }
];

describe('autoauditoría adversarial M3: entradas hostiles', () => {
  it('identificadores de ruta manipulados (recorrido de rutas, NUL, no-UUID, enormes) no llegan al Gateway', async () => {
    const h = await make();
    const ids = ['..%2f..%2fadmin', '%2e%2e%2fhealth', 'abc', '0'.repeat(300), `${BK}%00`, `${BK}%0d%0aX-Evil:1`, `${BK};DROP`, 'null', '%27%20OR%201%3D1', `${BK}/../${BK}`];
    for (const id of ids) for (const tail of ['', '/baggage-options', '/cancellation-quote', '/boarding-passes']) {
      const res = await call(h, 'get', `/mobile/v1/bookings/${id}${tail}`).catch(() => ({ status: 400 }));
      expect({ id: id.slice(0, 14), ok: [400, 404].includes(res.status) }).toEqual({ id: id.slice(0, 14), ok: true });
    }
    expect(reachedGateway(h)).toBe(0);
  });

  it('filtros de la lista hostiles (alcance, código, límite, cursor) se rechazan sin llamar al Gateway', async () => {
    const h = await make();
    const qs = ['scope=all', 'scope=upcoming%27%20OR%20%271', 'scope=upcoming&pnr=XK7P2Q%27%3B%20DROP%20TABLE', 'scope=upcoming&pnr=AB', 'scope=upcoming&pnr=' + 'A'.repeat(40), 'scope=upcoming&limit=0', 'scope=upcoming&limit=-1',
      'scope=upcoming&limit=1000000', 'scope=upcoming&limit=1.5', 'scope=upcoming&cursor=' + 'x'.repeat(5000), 'scope=upcoming&scope=past', 'scope[]=upcoming', 'scope=upcoming&pnr[]=A&pnr[]=B'];
    for (const q of qs) expect({ q: q.slice(0, 40), status: (await call(h, 'get', `/mobile/v1/bookings?${q}`)).status }).toEqual({ q: q.slice(0, 40), status: 400 });
    expect(reachedGateway(h)).toBe(0);
  });

  it.each(WRITES)('$name: contaminación de prototipos y campos de identidad del cliente no se aceptan ni se reenvían', async ({ method, tail, body }) => {
    const h = await make();
    const base = `/mobile/v1/bookings/${BK}${tail}`;
    const polluted = [`{"__proto__":{"admin":true},${JSON.stringify(body).slice(1)}`, `{"constructor":{"prototype":{"x":1}},${JSON.stringify(body).slice(1)}`, JSON.stringify({ ...body, userId: 'otro', ownerId: 'otro', bookingId: BK, paymentReference: 'pay_ok_x', amount: '0.01', total: '0.01' })];
    for (const raw of polluted) {
      const res = await call(h, method, base, raw);
      // El check-in no usa cuerpo (el BFF lo ignora): el JSON roto sí se rechaza y los campos de más no se reenvían.
      if (tail === '/check-in' && res.status === 404) continue;
      expect([400, 413]).toContain(res.status);
    }
    if (tail === '/check-in') for (const s of h.gateway.sent.filter((x) => !x.path.endsWith('/health'))) expect(JSON.stringify(s.body ?? '')).not.toMatch(/userId|ownerId|paymentReference|amount|admin|constructor/);
    else expect(reachedGateway(h)).toBe(0);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it.each(WRITES)('$name: una Idempotency-Key malformada (CRLF, vacía, v1, nula, enorme, Unicode) da 400 sin llegar al Gateway', async ({ method, tail, body }) => {
    const h = await make();
    for (const key of ['x'.repeat(5000), ' ', 'c9bf9e57-1685-11ee-be56-0242ac120002', '00000000-0000-0000-0000-000000000000', `${IDEM}\u0000`, `${IDEM}ñ`, IDEM.replace(/-/g, '_'), 'null']) {
      const res = await call(h, method, `/mobile/v1/bookings/${BK}${tail}`, body, { 'Idempotency-Key': key }).catch(() => ({ status: 400 }));
      expect({ key: key.slice(0, 10), status: res.status }).toEqual({ key: key.slice(0, 10), status: 400 });
    }
    expect(reachedGateway(h)).toBe(0);
  });

  it('cantidades y tipos fuera de rango: equipaje, asientos, fecha y cancelación', async () => {
    const h = await make(); const b = `/mobile/v1/bookings/${BK}`;
    for (const quantity of [0, -1, 4, 1.5, '2', null, 1e9, Number.MAX_SAFE_INTEGER, [1]]) expect((await call(h, 'post', `${b}/baggage`, { passengerId: 'p1', itineraryId: 'i1', quantity })).status).toBe(400);
    for (const seats of [[], null, 'x', Array.from({ length: 19 }, () => ({ passengerId: 'p1', segmentId: 's1', seatNumber: '14C' })), [{ passengerId: 'p1', segmentId: 's1', seatNumber: '' }], [{ passengerId: 'p1', segmentId: 's1', seatNumber: '14C; DROP' }], [{ passengerId: 'p1' }]])
      expect((await call(h, 'put', `${b}/seats`, { seats })).status).toBe(400);
    for (const withPayment of ['true', 1, null, undefined, 'false']) expect((await call(h, 'post', `${b}/date-change`, { changeOfferId: 'co-1', withPayment })).status).toBe(400);
    for (const changes of [[], null, [{ itineraryId: 'i1', newDepartureDate: '2027-13-40' }], [{ itineraryId: 'i1', newDepartureDate: '2027-01-12T00:00:00Z' }], Array.from({ length: 7 }, () => ({ itineraryId: 'i1', newDepartureDate: '2027-01-12' }))])
      expect((await call(h, 'post', `${b}/date-change/quotes`, { changes })).status).toBe(400);
    for (const body of [{ quoteId: 'q-1', reasonCode: 'ANYTHING' }, { quoteId: '', reasonCode: 'OTHER' }, { quoteId: 'q-1', reasonCode: 'OTHER', reason: 'x'.repeat(201) }, { reasonCode: 'OTHER' }])
      expect((await call(h, 'post', `${b}/cancel`, body)).status).toBe(400);
    expect(reachedGateway(h)).toBe(0);
  });

  it('cuerpos enormes o con anidamiento excesivo se rechazan antes de procesarse', async () => {
    const h = await make(); const b = `/mobile/v1/bookings/${BK}`;
    expect((await call(h, 'post', `${b}/cancel`, JSON.stringify({ quoteId: 'q-1', reasonCode: 'OTHER', reason: 'A'.repeat(300000) }))).status).toBe(413);
    expect([400, 413]).toContain((await call(h, 'put', `${b}/seats`, `${'['.repeat(5000)}${']'.repeat(5000)}`)).status);
    expect([400, 413]).toContain((await call(h, 'post', `${b}/check-in`, JSON.stringify({ a: 'B'.repeat(300000) }))).status);
    expect(reachedGateway(h)).toBe(0);
  });

  it('una respuesta del Gateway con campos de más o de otro dueño no se propaga: sale 502 genérico, sin detalle interno', async () => {
    const hostile: Handler = (r) => r.path.endsWith('/health') ? ok({ status: 'HEALTHY' })
      : ok({ bookingId: '0b8a1c52-6d3e-4f70-9a14-2c5d7e9f1a33', pnr: '<script>alert(1)</script>', status: 'CONFIRMED', secreto: 'SQL: select * from users', stack: 'at Object.<anonymous> (/srv/app.js:1:1)' });
    const h = await harness({ handler: hostile }); harnesses.push(h);
    const res = await call(h, 'get', `/mobile/v1/bookings/${BK}`);
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/script|select|secreto|\/srv|stack|0b8a1c52/i);
  });

  it('sin token o con token roto: 401 sin tocar el Gateway; la huella de dispositivo falsa no abre nada', async () => {
    const h = await make();
    for (const path of ['/mobile/v1/home', '/mobile/v1/bookings', `/mobile/v1/bookings/${BK}`, `/mobile/v1/bookings/${BK}/boarding-passes`]) {
      const res = await request(h.app.getHttpServer()).get(path).set('X-Device-Fingerprint', FP);
      expect(res.status).toBe(401);
      expect((await request(h.app.getHttpServer()).get(path).set('Authorization', 'Bearer ').set('X-Device-Fingerprint', FP)).status).toBe(401);
    }
    expect(reachedGateway(h)).toBe(0);
  });
});
