/* global __dirname, fetch, setTimeout, URL, RequestInit */
import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createTcp, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { parse } from 'yaml';
import { GatewayClient } from '../src/application/gateway-client';
import { BookingsService } from '../src/application/bookings-service';
import { MobileService } from '../src/application/mobile-service';
import { createApp } from '../src/infrastructure/app';
import { HttpGateway } from '../src/infrastructure/http-gateway';
import { MemoryLogger } from '../src/infrastructure/logger';
import { RateLimiter } from '../src/infrastructure/rate-limiter';
import { NoopTelemetry } from '../src/infrastructure/telemetry/noop-telemetry';
import { baseConfig, FakeClock, verifier } from './helpers';

/**
 * H3.1–H3.3 (auditoría MOVIL #4): el adaptador HTTP REAL (`HttpGateway`, fetch) contra un servidor `node:http` real en un puerto efímero, no contra el FakeGateway.
 * Cada comportamiento hostil se prueba en búsqueda y estado de vuelo, con el Gateway frío (instancia nueva) y activo (tras una respuesta correcta).
 * Se comprueba el estado emitido, que esté declarado en el OpenAPI móvil, que el cuerpo cumpla el esquema y que no se filtre nada del Gateway.
 */
const root = join(__dirname, '..', '..', '..', 'contracts', 'mobile');
interface Operation { responses: Record<string, { $ref?: string; content?: { 'application/json': { schema: { $ref: string } } } }> }
interface OpenApi { paths: Record<string, Record<string, Operation>>; components: { responses: Record<string, { content: { 'application/json': { schema: { $ref: string } } } }> } }
const doc = parse(readFileSync(join(root, 'mobile-bff-openapi.yaml'), 'utf8')) as OpenApi;
const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv); ajv.addSchema({ ...doc, $id: 'spec' } as unknown as object);
const schemaName = (op: Operation, status: number): string | undefined => {
  const declared = op.responses[String(status)]; if (!declared) return undefined;
  const content = declared.$ref ? doc.components.responses[declared.$ref.split('/').pop()!].content : declared.content;
  return content?.['application/json'].schema.$ref.split('/').pop();
};

const SECRET = 'SECRETO-DEL-GATEWAY';
const offer = { offerId: 'o1', airline: { code: 'GA', name: 'GabatAIR' }, grandTotal: { currency: 'USD', total: '120.00' }, itineraries: [{ itineraryId: 'i1', totalDurationMinutes: 55, stopsCount: 0, segments: [{ segmentId: 's1', flightNumber: 'GA101', marketingCarrier: 'GA', operatingCarrier: 'GA', departure: { iataCode: 'UIO', at: '2027-01-10T10:00:00-05:00' }, arrival: { iataCode: 'GYE', at: '2027-01-10T10:55:00-05:00' } }], pricingOptions: [{ cabinClass: 'ECONOMY', fareBrand: 'BASIC', availableSeats: 9, fareRules: { isRefundable: false, isChangeable: true }, baggageAllowance: { carryOnIncluded: 1 }, pricePerPassengerType: [{ passengerType: 'ADULT', price: { currency: 'USD', total: '120.00' } }] }] }] };
const status200 = { flightNumber: 'GA101', date: '2027-01-10', marketingCarrier: 'GA', operatingCarrier: 'GA', status: 'SCHEDULED', delayMinutes: 0, departure: { iataCode: 'UIO', scheduledAt: '2027-01-10T10:00:00-05:00' }, arrival: { iataCode: 'GYE', scheduledAt: '2027-01-10T10:55:00-05:00' } };
const searchGood = { totalOffers: 1, offers: [offer] };

interface Route { mutations: Array<[string, unknown]>; key: string; method: 'get' | 'post'; path: string; gateway: string; good: unknown; operation: string; missing: unknown }
const ROUTES: Route[] = [
  { mutations: [
      ['oferta con un itinerario vacío {}', { totalOffers: 1, offers: [{ ...offer, itineraries: [{}] }] }],
      ['oferta con itineraries vacío []', { totalOffers: 1, offers: [{ ...offer, itineraries: [] }] }],
      ['itinerario sin segments', { totalOffers: 1, offers: [{ ...offer, itineraries: [{ ...offer.itineraries[0], segments: [] }] }] }],
      ['itinerario sin pricingOptions', { totalOffers: 1, offers: [{ ...offer, itineraries: [{ ...offer.itineraries[0], pricingOptions: [] }] }] }],
      ['tramo vacío {}', { totalOffers: 1, offers: [{ ...offer, itineraries: [{ ...offer.itineraries[0], segments: [{}] }] }] }],
      ['precio sin currency', { totalOffers: 1, offers: [{ ...offer, grandTotal: { total: '1' } }] }],
      ['opción de cabina sin fareRules', { totalOffers: 1, offers: [{ ...offer, itineraries: [{ ...offer.itineraries[0], pricingOptions: [{ ...offer.itineraries[0].pricingOptions[0], fareRules: undefined }] }] }] }],
      ['totalOffers decimal', { ...searchGood, totalOffers: 1.5 }],
      ['totalOffers como cadena', { ...searchGood, totalOffers: '1' }],
      ['oferta que no es un objeto', { totalOffers: 1, offers: [7] }],
      ['stopsCount fuera de rango', { totalOffers: 1, offers: [{ ...offer, itineraries: [{ ...offer.itineraries[0], stopsCount: 2147483648 }] }] }],
      ['cabinClass desconocida', { totalOffers: 1, offers: [{ ...offer, itineraries: [{ ...offer.itineraries[0], pricingOptions: [{ ...offer.itineraries[0].pricingOptions[0], cabinClass: 'GOLD' }] }] }] }],
      ['fecha del tramo inválida', { totalOffers: 1, offers: [{ ...offer, itineraries: [{ ...offer.itineraries[0], segments: [{ ...offer.itineraries[0].segments[0], departure: { iataCode: 'UIO', at: 'ayer' } }] }] }] }]
    ], key: 'POST /mobile/v1/flights/search', method: 'post', path: '/mobile/v1/flights/search', gateway: '/search', good: searchGood, operation: 'POST /mobile/v1/flights/search', missing: { offers: [{}] } },
  { mutations: [
      ['delayMinutes como cadena', { ...status200, delayMinutes: '15' }],
      ['delayMinutes decimal', { ...status200, delayMinutes: 15.5 }],
      ['delayMinutes fuera de rango (2147483648)', { ...status200, delayMinutes: 2147483648 }],
      ['delayMinutes fuera de rango (negativo enorme)', { ...status200, delayMinutes: -2147483649 }],
      ['delayMinutes fuera de rango (más de una semana)', { ...status200, delayMinutes: 10081 }],
      ['status desconocido', { ...status200, status: 'EXPLODED' }],
      ['sin marketingCarrier', { ...status200, marketingCarrier: undefined }],
      ['departure vacío {}', { ...status200, departure: {} }],
      ['arrival sin scheduledAt', { ...status200, arrival: { iataCode: 'GYE' } }],
      ['scheduledAt inválido', { ...status200, departure: { iataCode: 'UIO', scheduledAt: 'pronto' } }],
      ['date inválida', { ...status200, date: '2027-02-31' }]
    ], key: 'GET /mobile/v1/flights/{flightNumber}/status', method: 'get', path: '/mobile/v1/flights/GA101/status?date=2027-01-10', gateway: '/status', good: status200, operation: 'GET /mobile/v1/flights/{flightNumber}/status', missing: { date: '2027-01-10' } }
];
const searchBody = { itineraries: [{ origin: 'UIO', destination: 'GYE', departureDate: '2027-01-10' }], passengers: { adults: 1 } };

type Behavior = (req: IncomingMessage, res: ServerResponse, route: Route) => void | Promise<void>;
const json = (res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(body); };
const MAX = 1024; // límite de respuesta que declara el adaptador en estas pruebas
const TIMEOUT = 400;
interface Case { name: string; behavior: Behavior; cold: [number, string, boolean?]; active: [number, string, boolean?] }
const BAD: [number, string] = [502, 'BAD_GATEWAY'];
const CASES: Case[] = [
  { name: '101 Switching Protocols sin cambio de protocolo y cierre (UND_ERR_SOCKET)', behavior: (req) => { req.socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: close\r\n\r\n'); }, cold: BAD, active: BAD },
  { name: '3xx con Location (302)', behavior: (_q, res) => { res.writeHead(302, { Location: `http://interno.invalid/${SECRET}` }); res.end(); }, cold: BAD, active: BAD },
  { name: '3xx con Location (308) y cuerpo', behavior: (_q, res) => { res.writeHead(308, { Location: '/otro' }); res.end(SECRET); }, cold: BAD, active: BAD },
  { name: '200 con el cuerpo cortado, retenido hasta agotar el plazo', behavior: (_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '900' }); res.write('{"flightNumber":"GA101","totalOf'); /* no termina */ }, cold: [503, 'GATEWAY_UNAVAILABLE', true], active: [504, 'GATEWAY_TIMEOUT'] },
  { name: 'cabeceras lentas (más que el plazo)', behavior: async (_q, res) => { await new Promise((r) => setTimeout(r, TIMEOUT * 3)); json(res, 200, '{}'); }, cold: [503, 'GATEWAY_UNAVAILABLE', true], active: [504, 'GATEWAY_TIMEOUT'] },
  { name: 'cuerpo lento (cabeceras a tiempo, cuerpo después del plazo)', behavior: async (_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.flushHeaders(); await new Promise((r) => setTimeout(r, TIMEOUT * 3)); res.end('{}'); }, cold: [503, 'GATEWAY_UNAVAILABLE', true], active: [504, 'GATEWAY_TIMEOUT'] },
  { name: 'JSON inválido', behavior: (_q, res) => json(res, 200, `{"x": ${SECRET}`), cold: BAD, active: BAD },
  { name: 'Content-Type incorrecto (text/html con JSON dentro)', behavior: (_q, res, route) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(JSON.stringify(route.good)); }, cold: BAD, active: BAD },
  { name: 'sin Content-Type', behavior: (_q, res, route) => { res.writeHead(200); res.end(JSON.stringify(route.good)); }, cold: BAD, active: BAD },
  { name: 'cuerpo vacío con 200', behavior: (_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(); }, cold: BAD, active: BAD },
  { name: 'cuerpo enorme (sobre el límite, con Content-Length)', behavior: (_q, res) => json(res, 200, JSON.stringify({ pad: SECRET.repeat(200) })), cold: BAD, active: BAD },
  { name: 'cuerpo enorme (sobre el límite, por trozos, sin Content-Length)', behavior: (_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{"pad":"'); for (let i = 0; i < 60; i++) res.write(SECRET.repeat(2)); res.end('"}'); }, cold: BAD, active: BAD },
  { name: 'conexión cerrada a mitad del cuerpo', behavior: (_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '900' }); res.write('{"flightNumber":"GA'); setTimeout(() => res.socket?.destroy(), 20); }, cold: BAD, active: BAD },
  { name: 'conexión cerrada sin responder (UND_ERR_SOCKET, después de conectar)', behavior: (req) => { req.socket.destroy(); }, cold: BAD, active: BAD },
  { name: '201 con JSON válido', behavior: (_q, res, route) => json(res, 201, JSON.stringify(route.good)), cold: BAD, active: BAD },
  { name: '202 con JSON válido', behavior: (_q, res, route) => json(res, 202, JSON.stringify(route.good)), cold: BAD, active: BAD },
  { name: '204 sin cuerpo', behavior: (_q, res) => { res.writeHead(204); res.end(); }, cold: BAD, active: BAD },
  { name: '200 con campos obligatorios faltantes', behavior: (_q, res, route) => json(res, 200, JSON.stringify(route.missing)), cold: BAD, active: BAD },
  { name: '200 con un array en vez de un objeto', behavior: (_q, res) => json(res, 200, '[]'), cold: BAD, active: BAD },
  { name: '200 con null', behavior: (_q, res) => json(res, 200, 'null'), cold: BAD, active: BAD },
  { name: '501 con JSON', behavior: (_q, res) => json(res, 501, JSON.stringify({ code: SECRET })), cold: BAD, active: BAD },
  { name: '500 con detalle interno', behavior: (_q, res) => json(res, 500, JSON.stringify({ code: 'SEAT_TAKEN', detail: SECRET })), cold: BAD, active: BAD },
  { name: '503 de Render (HTML)', behavior: (_q, res) => { res.writeHead(503, { 'Content-Type': 'text/html' }); res.end(`<html>${SECRET}</html>`); }, cold: [503, 'GATEWAY_UNAVAILABLE', true], active: [503, 'GATEWAY_UNAVAILABLE', false] },
  { name: '408', behavior: (_q, res) => json(res, 408, '{}'), cold: [503, 'GATEWAY_UNAVAILABLE', true], active: [504, 'GATEWAY_TIMEOUT'] },
  { name: 'protocolo HTTP inválido (basura en vez de una respuesta)', behavior: (req) => { req.socket.end(`NO-ES-HTTP ${SECRET}\r\n\r\n`); }, cold: BAD, active: BAD },
  { name: 'cabeceras duplicadas de Content-Length (protocolo inválido)', behavior: (req) => { req.socket.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nContent-Length: 5\r\n\r\n{}`); }, cold: BAD, active: BAD }
];

// [descripción, cabecera Retry-After, retryAfterSeconds esperado]: un número entero o una fecha HTTP válida → dentro de 1..3600; cualquier otra cosa → null (nunca el tope; MOVIL #6, H6.5).
const RETRY_AFTER: Array<[string, string | undefined, number | null]> = [
  ['2147483648', '2147483648', 3600], ['9223372036854775807', '9223372036854775807', 3600], ['cero', '0', 1], ['razonable (30)', '30', 30],
  ['negativo (-5)', '-5', null], ['decimal (7.9)', '7.9', null], ['no numérico (abc)', 'abc', null], ['vacío', '', null], ['ausente', undefined, null],
  ['«Mon, 42» (caso de audit-6)', 'Mon, 42', null], ['fecha con día de la semana incoherente', 'Tue, 07 Dec 2026 12:00:00 GMT', null], ['fecha con mes inexistente', 'Mon, 07 Foo 2026 12:00:00 GMT', null], ['fecha con día 31 de un mes de 30', 'Mon, 31 Nov 2026 12:00:00 GMT', null],
  ['fecha HTTP lejana', 'Tue, 08 Dec 2099 12:00:00 GMT', 3600], ['fecha HTTP pasada válida', 'Mon, 07 Dec 2020 12:00:00 GMT', 1]
];
let server: Server; let port = 0; let behavior: Behavior; let target = 0;
const sockets = new Set<Socket>();

beforeAll(async () => {
  server = createServer((req, res) => { void Promise.resolve(behavior(req, res, current)).catch(() => res.destroy()); });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)); port = (server.address() as AddressInfo).port; target = port;
});
afterEach(() => { for (const socket of sockets) socket.destroy(); });
afterAll(async () => { for (const socket of sockets) socket.destroy(); await new Promise<void>((resolve) => server.close(() => resolve())); });
let current: Route = ROUTES[0];

async function make(): Promise<{ app: Awaited<ReturnType<typeof createApp>>; client: GatewayClient }> {
  const config = { ...baseConfig, gatewayTimeoutMs: TIMEOUT, gatewayColdTimeoutMs: TIMEOUT, rateLimitPublicPerMin: 100000 };
  const clock = new FakeClock(); const telemetry = new NoopTelemetry();
  const real = new HttpGateway('http://127.0.0.1:1', ((url: URL | string, init?: RequestInit) => fetch(String(url).replace('127.0.0.1:1', `127.0.0.1:${target}`), init)) as typeof fetch, MAX);
  const client = new GatewayClient(real, { timeoutMs: TIMEOUT, coldTimeoutMs: TIMEOUT, coldAfterMs: config.gatewayColdAfterMs }, clock, telemetry);
  const service = new MobileService(client, { minAppVersion: config.minAppVersion, envName: config.envName, checkIn: { openHours: 48, closeMinutes: 60 }, testPaymentScenarios: false }, clock, config.healthDeepTimeoutMs);
  const app = await createApp({ config, service, bookings: new BookingsService(client, clock), gateway: client, verifier, logger: new MemoryLogger(), limiter: new RateLimiter(() => clock.now()), telemetry, clock });
  await app.init();
  return { app, client };
}
const apps: Array<{ close(): Promise<void> }> = [];
afterAll(async () => { await Promise.all(apps.map((a) => a.close())); });
const goodBehavior: Behavior = (_q, res, route) => json(res, 200, JSON.stringify(route.good));
async function hit(app: Awaited<ReturnType<typeof createApp>>, route: Route): Promise<{ status: number; body: Record<string, unknown>; headers?: Record<string, string> }> {
  const http = request(app.getHttpServer()); const req = route.method === 'get' ? http.get(route.path) : http.post(route.path).send(searchBody);
  const res = await req.set('X-Device-Fingerprint', 'device-fingerprint-0001'); return { status: res.status, body: res.body as Record<string, unknown>, headers: res.headers as Record<string, string> };
}
function check(route: Route, seen: { status: number; body: Record<string, unknown> }): void {
  const entry = Object.entries(doc.paths).flatMap(([p, ms]) => Object.entries(ms).map(([m, op]) => ({ key: `${m.toUpperCase()} ${p}`, op }))).find((o) => o.key === route.operation)!;
  expect({ status: seen.status, declared: Boolean(entry.op.responses[String(seen.status)]) }).toEqual({ status: seen.status, declared: true });
  const name = schemaName(entry.op, seen.status)!; const validate = ajv.getSchema(`spec#/components/schemas/${name}`)!;
  expect({ schema: name, valid: validate(seen.body), errors: validate.errors }).toEqual({ schema: name, valid: true, errors: null });
  expect(JSON.stringify(seen.body)).not.toContain(SECRET); expect(JSON.stringify(seen.body)).not.toContain('interno.invalid');
}

describe('H3.1–H3.3: adaptador HTTP real contra un servidor node:http real', () => {
  for (const route of ROUTES) describe(route.key, () => {
    for (const [name, body] of route.mutations) for (const mode of ['cold', 'active'] as const) it(`200 con datos incompletos o fuera de contrato: ${name} — Gateway ${mode === 'cold' ? 'frío' : 'activo'}`, async () => {
      current = route; const { app } = await make(); apps.push(app);
      if (mode === 'active') { behavior = goodBehavior; expect((await hit(app, route)).status).toBe(200); }
      behavior = (_q, res) => json(res, 200, JSON.stringify(body));
      const seen = await hit(app, route); expect({ status: seen.status, code: (seen.body as { error?: { code?: string } }).error?.code }).toEqual({ status: 502, code: 'BAD_GATEWAY' }); check(route, seen);
    });
    for (const [name, header, expected] of RETRY_AFTER) it(`429 con Retry-After ${name} → 429 con retryAfterSeconds ${expected === null ? 'descartado (null)' : `= ${expected}`}`, async () => {
      current = route; const { app } = await make(); apps.push(app); behavior = goodBehavior; expect((await hit(app, route)).status).toBe(200);
      behavior = (_q, res) => json(res, 429, JSON.stringify({ code: 'RATE_LIMIT_EXCEEDED', detail: SECRET }), header === undefined ? {} : { 'Retry-After': header });
      const seen = await hit(app, route); const error = (seen.body as { error: { code: string; retryAfterSeconds: number | null } }).error;
      expect({ status: seen.status, code: error.code, retryAfterSeconds: error.retryAfterSeconds }).toEqual({ status: 429, code: 'RATE_LIMIT_EXCEEDED', retryAfterSeconds: expected });
      expect(seen.headers?.['retry-after']).toBe(expected === null ? undefined : String(expected)); check(route, seen);
    });
    it('respuesta correcta: 200 con los datos (frío y activo)', async () => {
      current = route; behavior = goodBehavior; const { app } = await make(); apps.push(app);
      for (const mode of ['frío', 'activo']) { const seen = await hit(app, route); expect({ mode, status: seen.status }).toEqual({ mode, status: 200 }); check(route, seen); }
    });
    for (const c of CASES) for (const mode of ['cold', 'active'] as const) it(`${c.name} — Gateway ${mode === 'cold' ? 'frío' : 'activo'}`, async () => {
      current = route; const { app } = await make(); apps.push(app);
      if (mode === 'active') { behavior = goodBehavior; expect((await hit(app, route)).status).toBe(200); }
      behavior = c.behavior;
      const seen = await hit(app, route); const [status, code, warming] = c[mode]; const error = (seen.body as { error?: { code?: string; warming?: boolean } }).error;
      expect({ status: seen.status, code: error?.code, ...(warming !== undefined ? { warming: Boolean(error?.warming) } : {}) }).toEqual({ status, code, ...(warming !== undefined ? { warming } : {}) });
      check(route, seen);
    });
    for (const mode of ['cold', 'active'] as const) it(`conexión rechazada (nadie escucha) — Gateway ${mode === 'cold' ? 'frío' : 'activo'}`, async () => {
      current = route; const { app } = await make(); apps.push(app);
      if (mode === 'active') { behavior = goodBehavior; expect((await hit(app, route)).status).toBe(200); }
      const closed = createTcp(); await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r)); const dead = (closed.address() as AddressInfo).port; await new Promise<void>((r) => closed.close(() => r()));
      const before = target; target = dead;
      try {
        const seen = await hit(app, route); const error = (seen.body as { error: { code: string; warming: boolean } }).error;
        expect({ status: seen.status, code: error.code, warming: Boolean(error.warming) }).toEqual({ status: 503, code: 'GATEWAY_UNAVAILABLE', warming: mode === 'cold' }); check(route, seen);
      } finally { target = before; }
    });
  });
  it('un 404 válido del Gateway sigue siendo 404 en estado de vuelo', async () => {
    const route = ROUTES[1]; current = route; behavior = (_q, res) => json(res, 404, JSON.stringify({ code: 'FLIGHT_NOT_FOUND' })); const { app } = await make(); apps.push(app);
    const seen = await hit(app, route); expect(seen.status).toBe(404); check(route, seen);
  });
});
