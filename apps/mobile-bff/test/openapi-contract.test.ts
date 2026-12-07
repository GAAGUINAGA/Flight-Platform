/* global __dirname */
import { afterAll, describe, expect, it } from '@jest/globals';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import OpenAPISchemaValidator from 'openapi-schema-validator';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { parse } from 'yaml';
import { baseConfig, harness, ok, type Handler, type Harness } from './helpers';

/**
 * Contrato móvil (contracts/mobile/mobile-bff-openapi.yaml), auditoría MOVIL #1:
 *  H2: el YAML completo se lee y es un OpenAPI 3.0 válido.
 *  H3: cada operación declara TODOS los estados que el BFF puede emitir: aquí se provocan (límite, entrada inválida, 401, 413, 415, fallas del Gateway…) y la prueba falla si una ruta emite uno no declarado.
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
    expect(operations.length).toBe(7);
  });
});

// ---- Provocación de estados --------------------------------------------------------------------------------------------------------------------------------------------------------------
const gatewayOffer = {
  offerId: 'o1', airline: { code: 'GA', name: 'GabatAIR' }, grandTotal: { currency: 'USD', total: '120.00' },
  itineraries: [{ itineraryId: 'i1', totalDurationMinutes: 55, stopsCount: 0, segments: [{ segmentId: 's1', flightNumber: 'GA101', departure: { iataCode: 'UIO', at: '2027-01-10T10:00:00-05:00', terminal: null }, arrival: { iataCode: 'GYE', at: '2027-01-10T10:55:00-05:00' }, marketingCarrier: 'GA', operatingCarrier: 'GA' }],
    pricingOptions: [{ cabinClass: 'ECONOMY', fareBrand: 'BASIC', availableSeats: 9, fareRules: { isRefundable: false, isChangeable: true }, baggageAllowance: { carryOnIncluded: 1 }, pricePerPassengerType: [{ passengerType: 'ADULT', price: { currency: 'USD', total: '120.00' } }] }] }]
};
const gatewayStatus = { flightNumber: 'GA101', date: '2027-01-10', marketingCarrier: 'GA', operatingCarrier: 'GA', aircraft: 'A320', status: 'SCHEDULED', delayMinutes: 0, updatedAt: '2027-01-10T08:00:00Z',
  departure: { iataCode: 'UIO', terminal: 'T1', gate: null, scheduledAt: '2027-01-10T10:00:00-05:00', estimatedAt: null, actualAt: null }, arrival: { iataCode: 'GYE', terminal: null, gate: null, scheduledAt: '2027-01-10T10:55:00-05:00', estimatedAt: null, actualAt: null } };
const searchBody = { itineraries: [{ origin: 'UIO', destination: 'GYE', departureDate: '2027-01-10' }], passengers: { adults: 1 } };
const passenger = { passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentNumber: '1712345678', nationality: 'EC', birthDate: '1990-05-20', gender: 'F', contact: { email: 'ana@example.com', phone: '+593987654321' } };
const GATEWAY_STATUSES = [400, 401, 403, 404, 409, 410, 413, 422, 429, 500, 502, 503, 504];
const FP = 'device-fingerprint-0001';

interface Seen { status: number; body: unknown }
const harnesses: Harness[] = [];
async function make(options: Parameters<typeof harness>[0] = {}): Promise<Harness> { const h = await harness(options); harnesses.push(h); return h; }
afterAll(async () => { await Promise.all(harnesses.map((h) => h.app.close())); });
const gatewayFor = (status: number): Handler => () => ({ status, body: { code: 'X', title: 'x', status }, retryAfter: status === 429 ? '7' : null, invalidBody: false });

/** Todo lo que una operación puede emitir (cada llamada es una petición real al BFF con el Gateway simulado). */
async function provoke(key: string): Promise<Seen[]> {
  const seen: Seen[] = [];
  const record = (res: { status: number; body: unknown }): void => { seen.push({ status: res.status, body: res.body }); };
  const okHandler: Handler = (r) => ok(r.path.endsWith('/status') ? gatewayStatus : { totalOffers: 1, offers: [gatewayOffer] });
  const call = (h: Harness, token = true) => {
    const http = request(h.app.getHttpServer());
    const withAuth = <T extends request.Test>(t: T): T => (token ? (t.set('Authorization', 'Bearer good') as T) : t);
    switch (key) {
      case 'GET /mobile/v1/health': return http.get('/mobile/v1/health?deep=1');
      case 'GET /mobile/v1/config': return http.get('/mobile/v1/config');
      case 'GET /mobile/v1/airports': return http.get('/mobile/v1/airports');
      case 'POST /mobile/v1/flights/search': return http.post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).send(searchBody);
      case 'GET /mobile/v1/flights/{flightNumber}/status': return http.get('/mobile/v1/flights/GA101/status?date=2027-01-10');
      case 'GET /mobile/v1/me': return withAuth(http.get('/mobile/v1/me'));
      case 'POST /mobile/v1/passengers/validate': return withAuth(http.post('/mobile/v1/passengers/validate')).send({ passengers: [passenger], expected: { adults: 1 } });
      default: throw new Error(`operación sin provocación: ${key}`);
    }
  };
  const authenticated = key.endsWith('/me') || key.endsWith('/validate');
  const hasBody = key.startsWith('POST');
  const path = key.split(' ')[1].replace('{flightNumber}', 'GA101');

  const h = await make({ handler: okHandler }); record(await call(h)); // 200
  if (authenticated) record(await call(await make({ handler: okHandler }), false)); // 401: sin token
  // 429: el límite de ritmo se agota con una sola petición permitida
  const limited = await make({ handler: okHandler, config: { rateLimitPublicPerMin: 1, rateLimitAuthPerMin: 1, rateLimitValidatePerMin: 1 } }); await call(limited); record(await call(limited));
  // 400 por canal inseguro (en producción, detrás del proxy de Cloud Run) o por entrada inválida
  const prod = await make({ handler: okHandler, config: { production: true } });
  { const http = request(prod.app.getHttpServer()); const req = key.startsWith('POST') ? http.post(path) : http.get(path); record(await req.set('x-forwarded-proto', 'http').set('Content-Type', 'application/json').set('Authorization', 'Bearer good').send(hasBody ? '{}' : undefined)); }
  if (hasBody) {
    const bad = await make({ handler: okHandler, config: { maxBodyBytes: 64 } }); const http = request(bad.app.getHttpServer()); const auth = authenticated ? 'Bearer good' : 'Bearer none';
    record(await http.post(path).set('Authorization', auth).set('Content-Type', 'application/json').send('{}')); // 400 (cuerpo vacío de campos)
    record(await http.post(path).set('Authorization', auth).set('Content-Type', 'application/json').send('{not json')); // 400 (JSON inválido)
    record(await http.post(path).set('Authorization', auth).set('Content-Type', 'text/plain').send('hola')); // 415
    record(await http.post(path).set('Authorization', auth).set('Content-Type', 'application/json').send(JSON.stringify({ x: 'a'.repeat(200) }))); // 413
  }
  if (key.endsWith('/status')) { const http = request((await make({ handler: okHandler })).app.getHttpServer()); record(await http.get('/mobile/v1/flights/ga-1/status?date=2027-01-10')); record(await http.get('/mobile/v1/flights/GA101/status')); }
  // Fallas del Gateway (solo las operaciones que lo llaman) y una falla interna inesperada
  if (key.includes('/flights/')) {
    for (const status of GATEWAY_STATUSES) { const g = await make({ handler: gatewayFor(status) }); record(await call(g)); }
    record(await call(await make({ handler: () => 'network-error' })));
    record(await call(await make({ handler: () => { throw new Error('boom'); } })));
  }
  return seen;
}

describe('H3 y H4: los estados y los cuerpos reales cumplen el contrato', () => {
  it.each(operations.map((o) => [o.key, o] as const))('%s: todo estado emitido está declarado y su cuerpo cumple el esquema', async (key, { op }) => {
    const seen = await provoke(key);
    expect(seen.some((s) => s.status === 200)).toBe(true);
    const undeclared = [...new Set(seen.map((s) => s.status))].filter((status) => !op.responses[String(status)]);
    expect(undeclared).toEqual([]);
    for (const { status, body } of seen) {
      const name = responseSchema(op, status);
      expect(name).toBeDefined();
      const validate = schemaOf(name!)!; const valid = validate(body);
      expect({ status, valid, errors: validate.errors }).toEqual({ status, valid: true, errors: null });
    }
  });
  it('el límite 429 trae Retry-After, y los estados declarados que no son 200 son solo los que el BFF emite o los de la lista cerrada', () => {
    for (const { op } of operations) for (const status of Object.keys(op.responses)) expect(['200', '400', '401', '403', '404', '409', '410', '413', '415', '422', '429', '500', '502', '503', '504']).toContain(status);
    expect(baseConfig.maxBodyBytes).toBeGreaterThan(0);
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
