/* global fetch, require */
import { describe, expect, it, jest } from '@jest/globals';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { parse } from 'yaml';
import { parseRetryAfter, RETRY_AFTER_MAX, RETRY_AFTER_MIN } from '../src/domain/errors';
import { compiledSchemaCount, contractValidator } from '../src/infrastructure/contract-validator';
import { harness, ok } from './helpers';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { generate, YAML_PATH, OUT_PATH } = require('../scripts/gen-contract-schemas.cjs') as { generate: (yaml: string) => string; YAML_PATH: string; OUT_PATH: string };

/**
 * Validación de salida contra el contrato (auditoría MOVIL #5, H4.2–H4.4):
 *  - el módulo generado que usa el BFF coincide con el YAML (el BFF no lee el YAML en producción);
 *  - el contrato es estricto donde corresponde;
 *  - propiedades/fuzz: el BFF solo emite 200 si el cuerpo cumple el esquema; en otro caso, 502 BAD_GATEWAY;
 *  - el Retry-After del Gateway nunca sale del rango del contrato.
 */
jest.setTimeout(60_000); // la primera ejecución compila TypeScript (ts-jest) y puede tardar más de 5 s
const doc = parse(readFileSync(YAML_PATH, 'utf8')) as { components: { schemas: Record<string, { required?: string[]; additionalProperties?: boolean; properties?: Record<string, unknown> }> } };
const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv); ajv.addSchema({ ...doc, $id: 'spec' } as unknown as object);
const valid = (schema: string, body: unknown): boolean => ajv.getSchema(`spec#/components/schemas/${schema}`)!(body) as boolean;

describe('módulo de esquemas generado', () => {
  it('coincide EXACTAMENTE con contracts/mobile/mobile-bff-openapi.yaml (regenerar: node scripts/gen-contract-schemas.cjs)', () => {
    expect(readFileSync(OUT_PATH, 'utf8').replace(/\r\n/g, '\n')).toBe(generate(readFileSync(YAML_PATH, 'utf8')).replace(/\r\n/g, '\n'));
  });
  it('compila un validador por cada respuesta con cuerpo de cada operación (al cargar el módulo)', () => {
    const declared = Object.values(parse(readFileSync(YAML_PATH, 'utf8')).paths as Record<string, Record<string, { responses: Record<string, unknown> }>>).flatMap((m) => Object.values(m)).reduce((n, op) => n + Object.keys(op.responses).length, 0);
    expect(compiledSchemaCount()).toBe(declared);
  });
});

describe('el contrato es estricto donde corresponde', () => {
  const S = doc.components.schemas;
  it('los objetos que el BFF arma con datos del Gateway no admiten propiedades extra y declaran sus obligatorios', () => {
    for (const name of ['Money', 'SearchResponse', 'Offer', 'Itinerary', 'Segment', 'Endpoint', 'CabinPricing', 'FlightStatus', 'StatusEndpoint', 'ErrorEnvelope', 'FieldError']) expect({ name, additionalProperties: S[name].additionalProperties }).toEqual({ name, additionalProperties: false });
    expect(S.Offer.required).toEqual(['offerId', 'airline', 'itineraries', 'grandTotal']);
    expect(S.Itinerary.required).toEqual(['itineraryId', 'totalDurationMinutes', 'stopsCount', 'segments', 'pricingOptions']);
    expect(S.Segment.required).toEqual(expect.arrayContaining(['segmentId', 'flightNumber', 'departure', 'arrival', 'marketingCarrier', 'operatingCarrier']));
    expect(S.FlightStatus.required).toEqual(['flightNumber', 'date', 'marketingCarrier', 'operatingCarrier', 'departure', 'arrival', 'status']);
  });
  it('delayMinutes es entero o nulo, acotado; retryAfterSeconds va de 1 a 3600', () => {
    expect(S.FlightStatus.properties!.delayMinutes).toMatchObject({ type: 'integer', nullable: true, minimum: -1440, maximum: 10080 });
    const error = (S.ErrorEnvelope.properties!.error as { properties: Record<string, unknown> }).properties;
    expect(error.retryAfterSeconds).toMatchObject({ type: 'integer', nullable: true, minimum: 1, maximum: 3600 });
  });
});

describe('Retry-After del Gateway (MOVIL #6, H6.5)', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  it.each([['2147483648', 3600], ['9223372036854775807', 3600], ['9'.repeat(400), 3600], ['3601', 3600], ['0', 1], ['1', 1], ['7', 7], ['3600', 3600], ['  12 ', 12]])('número entero %s → %i', (value, expected) => { expect(parseRetryAfter(value, now)).toBe(expected); });
  it.each(['abc', '', '1e3', '0x10', 'Infinity', 'NaN', '5 seconds', '--1', '1,5', 'null', '-5', '-0', '+5', '7.9', 'Mon, 42', 'Mon,', 'Mon, 07 Dec 2026', 'Mon, 07 Dec 2026 12:00:00', 'mon, 07 dec 2026 12:00:00 gmt', 'Tue, 07 Dec 2026 12:00:00 GMT', 'Mon, 07 Foo 2026 12:00:00 GMT', 'Mon, 31 Nov 2026 12:00:00 GMT', 'Mon, 07 Dec 2026 25:00:00 GMT', 'Mon, 07 Dec 2026 12:60:00 GMT', 'Mon, 07 Dec 2026 12:00:00 UTC', 'Monday, 07-Dec-26 12:00:00 GMT', 'Mon Dec  7 12:00:00 2026'])('lo que no es un número entero ni una fecha HTTP válida (%j) → null, nunca el tope', (value) => { expect(parseRetryAfter(value, now)).toBeNull(); });
  it('una fecha HTTP válida se convierte en segundos y se limita; una en el pasado vale 1; ausente → null', () => {
    expect(parseRetryAfter('Mon, 07 Dec 2026 12:00:30 GMT', now)).toBe(30);
    expect(parseRetryAfter('Mon, 07 Dec 2026 12:00:00 GMT', now)).toBe(RETRY_AFTER_MIN);
    expect(parseRetryAfter('Mon, 07 Dec 2026 11:00:00 GMT', now)).toBe(RETRY_AFTER_MIN);
    expect(parseRetryAfter('Mon, 07 Dec 2020 12:00:00 GMT', now)).toBe(RETRY_AFTER_MIN);
    expect(parseRetryAfter('Tue, 08 Dec 2099 12:00:00 GMT', now)).toBe(RETRY_AFTER_MAX);
    expect(parseRetryAfter(null, now)).toBeNull(); expect(parseRetryAfter(undefined, now)).toBeNull();
  });
});

// ---- Propiedades / fuzz ----------------------------------------------------------------------------------------------------------------------------------------------------------------------
const offer = { offerId: 'o1', airline: { code: 'GA', name: 'GabatAIR' }, grandTotal: { currency: 'USD', total: '120.00' }, itineraries: [{ itineraryId: 'i1', totalDurationMinutes: 55, stopsCount: 0, segments: [{ segmentId: 's1', flightNumber: 'GA101', marketingCarrier: 'GA', operatingCarrier: 'GA', departure: { iataCode: 'UIO', at: '2027-01-10T10:00:00-05:00', terminal: null }, arrival: { iataCode: 'GYE', at: '2027-01-10T10:55:00-05:00' }, layoverMinutes: null, aircraft: 'A320', durationMinutes: 55, status: null }], pricingOptions: [{ cabinClass: 'ECONOMY', fareBrand: 'BASIC', availableSeats: 9, fareRules: { isRefundable: false, isChangeable: true }, baggageAllowance: { carryOnIncluded: 1 }, extraCheckedBaggagePrice: { currency: 'USD', total: '30.00' }, pricePerPassengerType: [{ passengerType: 'ADULT', price: { currency: 'USD', total: '120.00' } }] }] }] };
const searchGood = { totalOffers: 1, offers: [offer] };
const statusGood = { flightNumber: 'GA101', date: '2027-01-10', marketingCarrier: 'GA', operatingCarrier: 'GA', aircraft: 'A320', status: 'DELAYED', delayMinutes: 15, updatedAt: '2027-01-10T08:00:00Z',
  departure: { iataCode: 'UIO', terminal: 'T1', gate: null, scheduledAt: '2027-01-10T10:00:00-05:00', estimatedAt: null, actualAt: null }, arrival: { iataCode: 'GYE', terminal: null, gate: null, scheduledAt: '2027-01-10T10:55:00-05:00', estimatedAt: null, actualAt: null } };
const searchBody = { itineraries: [{ origin: 'UIO', destination: 'GYE', departureDate: '2027-01-10' }], passengers: { adults: 1 } };

type Path = Array<string | number>;
function paths(value: unknown, prefix: Path = []): Path[] {
  if (Array.isArray(value)) return [prefix, ...value.flatMap((entry, index) => paths(entry, [...prefix, index]))];
  if (typeof value === 'object' && value !== null) return [prefix, ...Object.entries(value).flatMap(([key, entry]) => paths(entry, [...prefix, key]))];
  return [prefix];
}
function mutate(source: unknown, path: Path, replacement: unknown, remove = false): unknown {
  const copy = JSON.parse(JSON.stringify(source)) as unknown;
  if (path.length === 0) return replacement;
  let node = copy as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) { const next = node?.[key]; if (typeof next !== 'object' || next === null) return copy; node = next as Record<string | number, unknown>; } // la ruta ya no existe tras una mutación anterior
  if (typeof node !== 'object' || node === null) return copy;
  const last = path[path.length - 1];
  if (remove) { if (Array.isArray(node)) node.splice(last as number, 1); else delete node[last]; } else node[last] = replacement;
  return copy;
}
const REPLACEMENTS: unknown[] = [null, '', 'x', 'abc-123', 0, -1, 1.5, 1e12, 2147483648, true, [], {}, [{}], { a: 1 }, '2027-13-45', '2027-01-10T10:00:00-05:00', '2027-01-11T03:00:00Z', '2027-01-10T04:59:00Z', 'NOPE'];
// Generador pseudoaleatorio con semilla (determinista).
function prng(seed: number): () => number { let state = seed >>> 0; return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; }; }

/** Un solo servidor por prueba y `fetch` (conexiones persistentes): miles de peticiones con supertest agotarían los puertos efímeros de Windows. */
interface Target { name: string; schema: string; good: unknown; identity: (body: unknown) => boolean; call: (base: string) => Promise<{ status: number; body: unknown }> }
/** Oráculo de identidad escrito aparte del servicio: la petición de las pruebas es GA101 el 2027-01-10 (estado) y UIO→GYE el 2027-01-10 (búsqueda). */
const at = (value: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((node, key) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined), value);
/** Fecha LOCAL de Ecuador (UTC−5 fijo, sin horario de verano), calculada a mano e independiente del servicio: el origen de las peticiones de esta prueba es UIO. */
const day = (value: unknown): unknown => { const ms = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isNaN(ms) ? undefined : new Date(ms - 5 * 3_600_000).toISOString().slice(0, 10); };
const statusIdentity = (body: unknown): boolean => at(body, 'flightNumber') === 'GA101' && at(body, 'date') === '2027-01-10' && day(at(body, 'departure', 'scheduledAt')) === '2027-01-10';
const searchIdentity = (body: unknown): boolean => {
  const offers = at(body, 'offers'); if (!Array.isArray(offers)) return false;
  return offers.every((o) => { const its = at(o, 'itineraries'); if (!Array.isArray(its) || its.length !== 1) return false; const segs = at(its[0], 'segments'); if (!Array.isArray(segs) || segs.length === 0) return false;
    return at(segs[0], 'departure', 'iataCode') === 'UIO' && at(segs[segs.length - 1], 'arrival', 'iataCode') === 'GYE' && day(at(segs[0], 'departure', 'at')) === '2027-01-10'; });
};
const TARGETS: Target[] = [
  { name: 'búsqueda', schema: 'SearchResponse', good: searchGood, identity: searchIdentity, call: async (base) => { const r = await fetch(`${base}/mobile/v1/flights/search`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Fingerprint': 'device-fingerprint-0001' }, body: JSON.stringify(searchBody) }); return { status: r.status, body: await r.json() as unknown }; } },
  { name: 'estado de vuelo', schema: 'FlightStatus', good: statusGood, identity: statusIdentity, call: async (base) => { const r = await fetch(`${base}/mobile/v1/flights/GA101/status?date=2027-01-10`); return { status: r.status, body: await r.json() as unknown }; } }
];
type H = Awaited<ReturnType<typeof harness>>;
const baseUrl = async (h: H): Promise<string> => { await h.app.listen(0, '127.0.0.1'); return (await h.app.getUrl()).replace('[::1]', '127.0.0.1'); };

describe.each(TARGETS)('propiedad de salida — $name', (target) => {
  let base = '';
  async function observe(h: H, gatewayBody: unknown): Promise<{ status: number; body: unknown }> {
    h.gateway.handler = () => ok(gatewayBody); return target.call(base);
  }
  /**
   * La propiedad (dos sentidos, MOVIL #6): (a) el BFF emite 200 SOLO si el cuerpo de salida cumple el esquema Y es la respuesta a lo pedido (identidad: mismo vuelo y fecha, misma ruta);
   * (b) un cuerpo de entrada que cumple el esquema y la identidad TAL CUAL sale como 200; en cualquier otro caso, 502 BAD_GATEWAY sin detalle.
   */
  function assertProperty(seen: { status: number; body: unknown }, label: string, input: unknown): void {
    if (seen.status === 200) { expect({ label, valid: valid(target.schema, seen.body), identity: target.identity(seen.body) }).toEqual({ label, valid: true, identity: true }); return; }
    expect({ label, status: seen.status, code: (seen.body as { error?: { code?: string } }).error?.code }).toEqual({ label, status: 502, code: 'BAD_GATEWAY' });
    expect({ label, inputWasValid: valid(target.schema, input) && target.identity(input) }).toEqual({ label, inputWasValid: false }); // un cuerpo correcto nunca se rechaza
  }
  it('el cuerpo correcto del Gateway da 200 y cumple el esquema', async () => {
    const h = await harness(); base = await baseUrl(h); const seen = await observe(h, target.good); expect(seen.status).toBe(200); expect(valid(target.schema, seen.body)).toBe(true); await h.app.close();
  });
  it('mutaciones sistemáticas: quitar o reemplazar CADA campo (cadena, decimal, enorme, nulo, vacío, objeto…) → 200 solo si cumple, si no 502', async () => {
    const h = await harness({ config: { rateLimitPublicPerMin: 1_000_000 } }); base = await baseUrl(h); let rejected = 0; let accepted = 0;
    try {
      for (const path of paths(target.good)) {
        const label = path.join('.') || '(raíz)';
        const variants: unknown[] = [...REPLACEMENTS.map((value) => mutate(target.good, path, value))]; if (path.length > 0) variants.push(mutate(target.good, path, undefined, true));
        for (const body of variants) { const seen = await observe(h, body); assertProperty(seen, label, body); if (seen.status === 200) accepted += 1; else rejected += 1; }
      }
    } finally { await h.app.close(); }
    expect(rejected).toBeGreaterThan(accepted); // la mayoría de las mutaciones rompe el contrato
    expect(accepted).toBeGreaterThan(0); // y algunas (p. ej. nulos donde se permiten) siguen siendo válidas: la prueba no es trivial
  }, 120_000);
  it('fuzz con semilla: 600 cuerpos con varias mutaciones a la vez', async () => {
    const h = await harness({ config: { rateLimitPublicPerMin: 1_000_000 } }); base = await baseUrl(h); const random = prng(20261207); const all = paths(target.good);
    try {
      for (let i = 0; i < 600; i++) {
        let body: unknown = target.good; const count = 1 + Math.floor(random() * 4);
        for (let k = 0; k < count; k++) { const path = all[Math.floor(random() * all.length)]; body = mutate(body, path, REPLACEMENTS[Math.floor(random() * REPLACEMENTS.length)], path.length > 0 && random() < 0.25); }
        assertProperty(await observe(h, body), `fuzz-${i}`, body);
      }
    } finally { await h.app.close(); }
  }, 120_000);
});

describe('validación de salida de errores y registro', () => {
  it('un éxito que no cumple el contrato da 502 BAD_GATEWAY y registra operación y RUTA del campo, sin valores', async () => {
    const h = await harness({ handler: () => ok({ ...statusGood, delayMinutes: 'SECRETO-DEL-GATEWAY' }) });
    const res = await request(h.app.getHttpServer()).get('/mobile/v1/flights/GA101/status?date=2027-01-10');
    expect(res.status).toBe(502); expect(res.body.error.code).toBe('BAD_GATEWAY'); expect(JSON.stringify(res.body)).not.toContain('SECRETO');
    const entry = h.logger.entries.at(-1)!;
    expect(entry.operation).toBe('GET /mobile/v1/flights/:flightNumber/status'); expect(entry.status).toBe(502); expect(entry.contractViolation).toMatch(/^\/delayMinutes/);
    expect(JSON.stringify(entry)).not.toContain('SECRETO'); await h.app.close();
  });
  it('un error propio con un valor fuera del contrato nunca sale tal cual (el constructor limita retryAfterSeconds)', async () => {
    const h = await harness({ handler: () => ({ status: 429, body: { code: 'RATE_LIMIT_EXCEEDED' }, retryAfter: '2147483648', invalidBody: false }) });
    const res = await request(h.app.getHttpServer()).get('/mobile/v1/flights/GA101/status?date=2027-01-10');
    expect(res.status).toBe(429); expect(res.body.error.retryAfterSeconds).toBe(3600); expect(res.headers['retry-after']).toBe('3600'); await h.app.close();
  });
  it('el esquema rechaza lo que el contrato prohíbe', () => {
    expect(contractValidator.check('GET /mobile/v1/flights/:flightNumber/status', 200, { ...statusGood, extra: 1 })).toMatch(/extra/);
    expect(contractValidator.check('GET /mobile/v1/flights/:flightNumber/status', 200, { ...statusGood, delayMinutes: 1.5 })).toMatch(/delayMinutes/);
    expect(contractValidator.check('GET /mobile/v1/flights/:flightNumber/status', 200, { ...statusGood, delayMinutes: 99999 })).toMatch(/delayMinutes/);
    expect(contractValidator.check('GET /mobile/v1/flights/:flightNumber/status', 200, statusGood)).toBeNull();
    expect(contractValidator.check('GET /nada', 200, {})).toBeNull();
  });
});
