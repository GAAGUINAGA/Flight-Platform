import { afterEach, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { fieldsFromInvalidParams } from '../src/domain/fields';
import { fromGatewayFailure, knownCodes } from '../src/domain/errors';
import { baseConfig, harness, ok, type Harness } from './helpers';

let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });
const http = (): ReturnType<typeof request> => request(h!.app.getHttpServer());
const FP = 'device-fingerprint-0001';
const TRACE = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
const searchBody = { itineraries: [{ origin: 'UIO', destination: 'GYE', departureDate: '2027-01-10' }], passengers: { adults: 1 } };
const gatewayOffer = {
  offerId: 'o1', airline: { code: 'GA', name: 'GabatAIR', internal: 'x' }, grandTotal: { currency: 'USD', total: '120.00' }, secretField: 'no debe salir',
  itineraries: [{ itineraryId: 'i1', totalDurationMinutes: 55, stopsCount: 0, hidden: 1, segments: [{ segmentId: 's1', flightNumber: 'GA101', departure: { iataCode: 'UIO', at: '2027-01-10T10:00:00Z', terminal: null, extra: 1 }, arrival: { iataCode: 'GYE', at: '2027-01-10T10:55:00Z' }, marketingCarrier: 'GA', operatingCarrier: 'GA', providerCode: 'X' }],
    pricingOptions: [{ cabinClass: 'ECONOMY', fareBrand: 'BASIC', availableSeats: 9, fareRules: { isRefundable: false, isChangeable: true }, baggageAllowance: { carryOnIncluded: 1 }, pricePerPassengerType: [{ passengerType: 'ADULT', price: { currency: 'USD', total: '120.00' } }], supplierCost: 5 }] }]
};

describe('E01 health y E02 config', () => {
  it('health sin deep no llama al Gateway', async () => {
    h = await harness(); const res = await http().get('/mobile/v1/health');
    expect(res.status).toBe(200); expect(res.body).toEqual({ bff: 'UP' }); expect(h.gateway.sent).toHaveLength(0);
  });
  it('health?deep=1 despierta el Gateway y responde UP o WARMING', async () => {
    h = await harness(); expect((await http().get('/mobile/v1/health?deep=1')).body).toEqual({ bff: 'UP', gateway: 'UP' });
    await h.app.close(); h = await harness({ handler: () => 'network-error' });
    expect((await http().get('/mobile/v1/health?deep=1')).body).toEqual({ bff: 'UP', gateway: 'WARMING' });
  });
  it('config es pública, con caché de 5 min, sin Gateway y sin escenarios de pago de prueba', async () => {
    h = await harness(); const res = await http().get('/mobile/v1/config');
    expect(res.status).toBe(200); expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.body).toEqual({ minAppVersion: '0.1.0', envName: 'test', checkIn: { openHours: 48, closeMinutes: 60 }, testPaymentScenarios: false });
    expect(h.gateway.sent).toHaveLength(0);
  });
});

describe('E03 búsqueda', () => {
  it('exige X-Device-Fingerprint', async () => {
    h = await harness();
    const res = await http().post('/mobile/v1/flights/search').send(searchBody);
    expect(res.status).toBe(400); expect(res.body.error).toMatchObject({ code: 'VALIDATION_FAILED', category: 'VALIDATION', retryable: false });
    expect(res.body.error.fields[0]).toMatchObject({ path: 'X-Device-Fingerprint', reason: 'REQUIRED' }); expect(h.gateway.sent).toHaveLength(0);
  });
  it('reenvía solo lo validado y devuelve la oferta con lista blanca (sin campos internos)', async () => {
    h = await harness({ handler: () => ok({ totalOffers: 1, offers: [gatewayOffer], internalDebug: 1 }) });
    const res = await http().post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).send(searchBody);
    expect(res.status).toBe(200); expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.totalOffers).toBe(1);
    const text = JSON.stringify(res.body);
    for (const leaked of ['secretField', 'internal', 'hidden', 'providerCode', 'supplierCost', 'internalDebug', '"extra"']) expect(text).not.toContain(leaked);
    expect(res.body.offers[0]).toMatchObject({ offerId: 'o1', airline: { code: 'GA' }, itineraries: [{ itineraryId: 'i1', segments: [{ segmentId: 's1', departure: { iataCode: 'UIO' } }], pricingOptions: [{ cabinClass: 'ECONOMY' }] }] });
    expect(h.gateway.sent[0]).toMatchObject({ method: 'POST', path: '/api/v2/vuelos/search', body: searchBody });
    expect(h.gateway.sent[0].headers['X-Device-Fingerprint']).toBe(FP);
    expect(h.gateway.sent[0].headers.Authorization).toBeUndefined();
  });
  it('rechaza claves desconocidas (esquema estricto) y no llama al Gateway', async () => {
    h = await harness();
    const res = await http().post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).send({ ...searchBody, price: 1 });
    expect(res.status).toBe(400); expect(res.body.error.code).toBe('VALIDATION_FAILED'); expect(h.gateway.sent).toHaveLength(0);
    expect(JSON.stringify(res.body)).not.toContain('"price":1');
  });
  it('traduce un error del Gateway SIN reenviar su cuerpo ni su type', async () => {
    h = await harness({ handler: () => ({ status: 400, retryAfter: null, invalidBody: false, body: { type: 'https://interno/x', code: 'VALIDATION_FAILED', detail: 'detalle interno SECRETO', invalidParams: [{ name: 'itineraries.0.origin', reason: 'INVALID_FORMAT' }] } }) });
    const res = await http().post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).send(searchBody);
    expect(res.status).toBe(400); expect(JSON.stringify(res.body)).not.toMatch(/SECRETO|interno\/x/);
    expect(res.body.error).toMatchObject({ code: 'VALIDATION_FAILED', category: 'VALIDATION', message: 'Revisa los datos ingresados.' });
    expect(res.body.error.fields[0]).toMatchObject({ path: 'itineraries.0.origin', reason: 'INVALID_FORMAT' });
  });
  it('Gateway frío que no responde: 503 con warming:true y retryAfterSeconds 5', async () => {
    h = await harness({ handler: () => 'network-error' });
    const res = await http().post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).send(searchBody);
    expect(res.status).toBe(503); expect(res.body.error).toMatchObject({ code: 'GATEWAY_UNAVAILABLE', category: 'UNAVAILABLE', retryable: true, retryAfterSeconds: 5, warming: true });
  });
});

describe('E05 estado de vuelo', () => {
  it('es público, cacheable 30 s y devuelve solo la lista blanca', async () => {
    h = await harness({ handler: () => ok({ flightNumber: 'GA101', date: '2027-01-10', marketingCarrier: 'GA', operatingCarrier: 'GA', status: 'DELAYED', delayMinutes: 15, departure: { iataCode: 'UIO', scheduledAt: '2027-01-10T10:00:00Z', gate: 'A1', pilot: 'x' }, arrival: { iataCode: 'GYE', scheduledAt: '2027-01-10T10:55:00Z' }, internalNote: 'x' }) });
    const res = await http().get('/mobile/v1/flights/GA101/status?date=2027-01-10');
    expect(res.status).toBe(200); expect(res.headers['cache-control']).toBe('public, max-age=30');
    expect(res.body).toMatchObject({ flightNumber: 'GA101', status: 'DELAYED', departure: { gate: 'A1' } });
    expect(JSON.stringify(res.body)).not.toMatch(/pilot|internalNote/);
    expect(h.gateway.sent[0].path).toBe('/api/v2/vuelos/flights/GA101/status');
  });
  it('valida número y fecha antes de llamar al Gateway; 404 del Gateway es NOT_FOUND', async () => {
    h = await harness({ handler: () => ({ status: 404, body: { code: 'FLIGHT_STATUS_NOT_AVAILABLE' }, retryAfter: null, invalidBody: false }) });
    expect((await http().get('/mobile/v1/flights/ga-1/status?date=2027-01-10')).status).toBe(400);
    expect((await http().get('/mobile/v1/flights/GA101/status?date=hoy')).status).toBe(400);
    expect(h.gateway.sent).toHaveLength(0);
    const res = await http().get('/mobile/v1/flights/GA101/status?date=2027-01-10');
    expect(res.status).toBe(404); expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('E06 /me y autenticación', () => {
  it('sin token o con token inválido: 401 UNAUTHENTICATED', async () => {
    h = await harness();
    for (const header of [undefined, 'Bearer mal', 'Basic abc']) {
      const req = http().get('/mobile/v1/me'); if (header) req.set('Authorization', header);
      const res = await req; expect(res.status).toBe(401); expect(res.body.error).toMatchObject({ code: 'UNAUTHENTICATED', category: 'UNAUTHENTICATED' });
    }
  });
  it('con token válido devuelve solo userId, emailVerified y nombre (sin rol ni correo)', async () => {
    h = await harness(); const res = await http().get('/mobile/v1/me').set('Authorization', 'Bearer good');
    expect(res.status).toBe(200); expect(res.body).toEqual({ userId: 'user-123', emailVerified: true, name: 'Ana' }); expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('E24 validación de pasajeros', () => {
  const adult = (extra: Record<string, unknown> = {}) => ({ passengerId: 'p1', passengerType: 'ADULT', firstName: 'María José', lastName: "O'Neil-Pérez", documentNumber: 'AB12345', nationality: 'EC', birthDate: '1990-05-20', gender: 'F', contact: { email: 'ana@example.com', phone: '+593991234567' }, ...extra });
  const expected = { adults: 1 };
  const post = (body: unknown) => http().post('/mobile/v1/passengers/validate').set('Authorization', 'Bearer good').send(body as object);

  it('exige sesión', async () => { h = await harness(); expect((await http().post('/mobile/v1/passengers/validate').send({ passengers: [adult()], expected })).status).toBe(401); });
  it('un pasajero válido no tiene incumplimientos y NO llama al Gateway', async () => {
    h = await harness(); const res = await post({ passengers: [adult()], expected });
    expect(res.status).toBe(200); expect(res.body).toEqual({ valid: true, fields: [] }); expect(h.gateway.sent).toHaveLength(0);
  });
  it('devuelve los mismos incumplimientos que passenger-rules, con la forma común de fields', async () => {
    h = await harness();
    const res = await post({ passengers: [adult({ firstName: 'Ana3', documentNumber: '12', email: undefined, birthDate: '2999-01-01', contact: { email: 'nada', phone: '0991' } })], expected });
    expect(res.status).toBe(200); expect(res.body.valid).toBe(false);
    const by = Object.fromEntries(res.body.fields.map((f: { field: string }) => [f.field, f]));
    expect(by.firstName).toMatchObject({ path: 'passengers.0.firstName', passengerIndex: 0, passengerId: 'p1', uiField: 'firstName', reason: 'INVALID_FORMAT' });
    expect(by.documentNumber.reason).toBe('INVALID_FORMAT');
    expect(by['contact.email']).toMatchObject({ uiField: 'email', reason: 'INVALID_FORMAT' });
    expect(by['contact.phone']).toMatchObject({ uiField: 'phone', reason: 'INVALID_FORMAT' });
    expect(by.birthDate.reason).toBe('OUT_OF_RANGE');
    expect(typeof by.firstName.message).toBe('string');
    expect(JSON.stringify(res.body)).not.toContain('Ana3');
  });
  it('campo vacío = REQUIRED; edad por tipo = AGE_NOT_ALLOWED_FOR_TYPE; id repetido = DUPLICATED; conjunto = INCONSISTENT', async () => {
    h = await harness();
    const young = adult({ passengerId: 'p2', passengerType: 'CHILD', birthDate: '1990-05-20', lastName: '' });
    const res = await post({ passengers: [adult(), adult({ passengerId: 'p1' }), young], expected: { adults: 2, children: 1 } });
    const reasons = res.body.fields.map((f: { field: string; reason: string; passengerIndex: number | null }) => `${f.passengerIndex}:${f.field}:${f.reason}`);
    expect(reasons).toEqual(expect.arrayContaining(['1:passengerId:DUPLICATED', '2:birthDate:AGE_NOT_ALLOWED_FOR_TYPE', '2:lastName:REQUIRED']));
    const mismatch = await post({ passengers: [adult()], expected: { adults: 2 } });
    expect(mismatch.body.fields.find((f: { passengerIndex: number | null }) => f.passengerIndex === null)).toMatchObject({ path: 'passengers', reason: 'INCONSISTENT' });
  });
  it('esquema estricto: clave desconocida → 400, sin eco del valor', async () => {
    h = await harness(); const res = await post({ passengers: [adult({ amount: 5 })], expected });
    expect(res.status).toBe(400); expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
  it('límite propio de 30 por minuto por sub, con Retry-After', async () => {
    h = await harness(); let last = await post({ passengers: [adult()], expected });
    for (let i = 0; i < 30; i += 1) last = await post({ passengers: [adult()], expected });
    expect(last.status).toBe(429); expect(last.body.error).toMatchObject({ code: 'RATE_LIMIT_EXCEEDED', category: 'RATE_LIMITED', retryable: true });
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('correlación, traza y registros', () => {
  it('conserva un X-Correlation-Id seguro y crea uno nuevo si falta o es raro; lo devuelve siempre', async () => {
    h = await harness();
    expect((await http().get('/mobile/v1/health').set('X-Correlation-Id', 'abc-123')).headers['x-correlation-id']).toBe('abc-123');
    const fresh = (await http().get('/mobile/v1/health').set('X-Correlation-Id', 'raro con espacios')).headers['x-correlation-id'];
    expect(fresh).toMatch(/^[0-9a-f-]{36}$/); expect((await http().get('/mobile/v1/health')).headers['x-request-id']).toBeDefined();
  });
  it('valida, reenvía al Gateway y devuelve traceparent; no inventa uno si falta o es inválido', async () => {
    h = await harness({ handler: () => ok({ totalOffers: 0, offers: [] }) });
    const res = await http().post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).set('traceparent', TRACE).set('tracestate', 'k=v').set('X-Correlation-Id', 'c-1').send(searchBody);
    expect(res.headers.traceparent).toBe(TRACE);
    expect(h.gateway.sent[0].headers).toMatchObject({ traceparent: TRACE, tracestate: 'k=v', 'X-Correlation-Id': 'c-1' });
    const bad = await http().post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).set('traceparent', 'xx').send(searchBody);
    expect(bad.headers.traceparent).toBeUndefined(); expect(h.gateway.sent[1].headers.traceparent).toBeUndefined();
    expect((await http().get('/mobile/v1/health')).headers.traceparent).toBeUndefined();
  });
  it('el cuerpo de error lleva el mismo correlationId', async () => {
    h = await harness(); const res = await http().get('/mobile/v1/me').set('X-Correlation-Id', 'corr-9');
    expect(res.body.error.correlationId).toBe('corr-9'); expect(res.headers['x-correlation-id']).toBe('corr-9');
  });
  it('registra una línea por petición con correlación y traza, sin PII ni token ni cuerpo', async () => {
    h = await harness({ handler: () => ok({ totalOffers: 0, offers: [] }) });
    await http().post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).set('traceparent', TRACE).set('X-Correlation-Id', 'c-2').set('Authorization', 'Bearer good').send(searchBody);
    await http().get('/mobile/v1/me').set('Authorization', 'Bearer good');
    const [search, me] = h.logger.entries;
    expect(search).toMatchObject({ operation: 'POST /mobile/v1/flights/search', status: 200, outcome: 'ok', correlationId: 'c-2', traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331', gatewayCalls: 1 });
    expect(me.ownerId).toMatch(/^[0-9a-f]{12}$/); expect(me.ownerId).not.toContain('user-123');
    const dump = JSON.stringify(h.logger.entries);
    for (const forbidden of ['good', 'UIO', 'GYE', FP, 'user-123', 'Ana']) expect(dump).not.toContain(forbidden);
  });
});

describe('transporte y seguridad', () => {
  it('cabeceras de seguridad, sin X-Powered-By y sin CORS', async () => {
    h = await harness(); const res = await http().get('/mobile/v1/health').set('Origin', 'https://otra.pagina');
    expect(res.headers['x-powered-by']).toBeUndefined(); expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff'); expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'"); expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['strict-transport-security']).toBeDefined(); expect(res.headers['cache-control']).toBe('no-store');
  });
  it('POST sin application/json → 415; cuerpo demasiado grande → 413; JSON roto → 400', async () => {
    h = await harness({ config: { maxBodyBytes: 1024 } });
    expect((await http().post('/mobile/v1/flights/search').set('Content-Type', 'text/plain').send('x')).status).toBe(415);
    expect((await http().post('/mobile/v1/flights/search').set('Content-Type', 'application/json').send(JSON.stringify({ a: 'x'.repeat(2000) }))).status).toBe(413);
    const broken = await http().post('/mobile/v1/flights/search').set('Content-Type', 'application/json').send('{rota');
    expect(broken.status).toBe(400); expect(broken.body.error.code).toBe('MALFORMED_REQUEST');
  });
  it('rutas inexistentes (administración, v1, comodín) → 404 con el error estándar', async () => {
    h = await harness();
    for (const path of ['/api/admin/v1/flights', '/mobile/v1/admin/flights', '/mobile/v1/operaciones/vuelos', '/mobile/v1/proxy/api/v2/vuelos/search', '/health']) {
      const res = await http().get(path); expect(res.status).toBe(404); expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect(h.gateway.sent).toHaveLength(0);
  });
  it('un token de administrador no desbloquea nada extra: no existen rutas de administración', async () => {
    h = await harness(); const res = await http().get('/mobile/v1/admin/web-bookings').set('Authorization', 'Bearer good');
    expect(res.status).toBe(404);
  });
  it('límite público de 60/min por huella + IP', async () => {
    h = await harness(); let last = await http().get('/mobile/v1/config').set('X-Device-Fingerprint', FP);
    for (let i = 0; i < 60; i += 1) last = await http().get('/mobile/v1/config').set('X-Device-Fingerprint', FP);
    expect(last.status).toBe(429); expect(last.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});

describe('errores: tabla de traducción', () => {
  it('categoría por estado HTTP primero, luego por código', () => {
    const cases: Array<[number, string | undefined, string]> = [[400, undefined, 'VALIDATION'], [401, 'VALIDATION_FAILED', 'UNAUTHENTICATED'], [403, undefined, 'FORBIDDEN'], [404, undefined, 'NOT_FOUND'], [409, undefined, 'CONFLICT'], [410, undefined, 'GONE'], [422, undefined, 'UNPROCESSABLE'], [429, undefined, 'RATE_LIMITED'], [502, undefined, 'UNAVAILABLE'], [503, undefined, 'UNAVAILABLE'], [504, undefined, 'UNAVAILABLE'], [500, undefined, 'UNAVAILABLE'], [501, undefined, 'UNAVAILABLE'], [408, undefined, 'UNAVAILABLE']];  // traducción cerrada: 500/501/408 ya no se reenvían (BAD_GATEWAY / GATEWAY_TIMEOUT, categoría UNAVAILABLE)
    for (const [status, code, category] of cases) expect(fromGatewayFailure({ status, body: code ? { code } : undefined }).category).toBe(category);
  });
  it('solo los 4 type del canal WEB se traducen; cualquier otro se ignora', () => {
    expect(fromGatewayFailure({ status: 403, body: { type: 'https://flight-platform.dev/problems/email-not-verified' } }).code).toBe('EMAIL_NOT_VERIFIED');
    expect(fromGatewayFailure({ status: 403, body: { type: 'https://flight-platform.dev/problems/email-not-verified-x' } }).code).toBe('FORBIDDEN');
    expect(fromGatewayFailure({ status: 409, body: { type: 'https://evil/web-payments-disabled', code: 'CODIGO_RARO' } }).code).toBe('UNKNOWN_GATEWAY_ERROR');
  });
  it('todo código del catálogo tiene mensaje en español y un código desconocido cae a uno genérico', () => {
    for (const code of knownCodes()) expect(fromGatewayFailure({ status: 400, body: { code } }).message.length).toBeGreaterThan(5);
    expect(fromGatewayFailure({ status: 400, body: { code: 'DETALLE_INTERNO_X' } }).message).toBe('No pudimos completar la operación.');
  });
  it('Retry-After del Gateway se conserva como retryAfterSeconds', () => {
    expect(fromGatewayFailure({ status: 429, body: {}, retryAfter: '7' })).toMatchObject({ retryAfterSeconds: 7, retryable: true });
  });
  it('fields: nombres con y sin input., pasajero resuelto por la petición, equipaje y un reason fuera de la lista se descarta', () => {
    const fields = fieldsFromInvalidParams([{ name: 'input.passengers.1.contact.email', reason: 'INVALID_FORMAT' }, { name: 'passengers.0.extraBaggage.2.quantity', reason: 'OUT_OF_RANGE' }, { name: 'passengers', reason: 'INCONSISTENT' }, { name: 'passengers.0.firstName', reason: 'cualquier cosa' }], ['p1', 'p2']);
    expect(fields[0]).toEqual({ path: 'passengers.1.contact.email', passengerIndex: 1, passengerId: 'p2', field: 'contact.email', uiField: 'email', itemIndex: null, reason: 'INVALID_FORMAT' });
    expect(fields[1]).toMatchObject({ field: 'extraBaggage.2.quantity', uiField: 'extraBaggage', itemIndex: 2, passengerId: 'p1' });
    expect(fields[2]).toMatchObject({ passengerIndex: null, passengerId: null, reason: 'INCONSISTENT' });
    expect(fields[3].reason).toBeNull();
  });
});

describe('configuración', () => {
  it('en producción exige https y jwksUri; sin GATEWAY_BASE_URL no arranca', async () => {
    const { loadConfig } = await import('../src/infrastructure/config');
    const issuers = JSON.stringify(baseConfig.jwtIssuers);
    expect(() => loadConfig({})).toThrow('GATEWAY_BASE_URL is required');
    expect(() => loadConfig({ NODE_ENV: 'production', GATEWAY_BASE_URL: 'http://x', JWT_ISSUERS: issuers })).toThrow('https');
    expect(() => loadConfig({ NODE_ENV: 'production', GATEWAY_BASE_URL: 'https://x', JWT_ISSUERS: JSON.stringify([{ iss: 'a', aud: 'b', publicKeyFile: 'k.pem' }]) })).toThrow('jwksUri');
    expect(() => loadConfig({ NODE_ENV: 'production', GATEWAY_BASE_URL: 'https://x', JWT_ISSUERS: issuers, TEST_PAYMENT_SCENARIOS: 'true' })).toThrow('TEST_PAYMENT_SCENARIOS');
    expect(loadConfig({ NODE_ENV: 'production', GATEWAY_BASE_URL: 'https://x', JWT_ISSUERS: issuers }).gatewayColdTimeoutMs).toBe(45000);
  });
});
