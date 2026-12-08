/* global __dirname, fetch, setTimeout, URL, RequestInit */
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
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
 * M2 — PRUEBAS CONTRA EL ADAPTADOR HTTP REAL (`HttpGateway`, fetch) para las operaciones de la compra: un servidor `node:http` real en un puerto efímero, no el FakeGateway.
 * Cada comportamiento hostil del Gateway se prueba en E04, E08, E09, E10 y E11, con el Gateway frío (instancia nueva) y activo (tras una respuesta correcta). Se comprueba:
 * el estado emitido está declarado en el OpenAPI móvil, el cuerpo cumple su esquema, no se filtra nada del Gateway y, con el Gateway frío que no despierta, una operación con efectos NO llega a enviarse.
 */
jest.setTimeout(120_000);
const root = join(__dirname, '..', '..', '..', 'contracts', 'mobile');
interface Operation { responses: Record<string, { $ref?: string; content?: { 'application/json': { schema: { $ref: string } } } }> }
interface OpenApi { paths: Record<string, Record<string, Operation>>; components: { responses: Record<string, { content: { 'application/json': { schema: { $ref: string } } } }> } }
const doc = parse(readFileSync(join(root, 'mobile-bff-openapi.yaml'), 'utf8')) as OpenApi;
const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv); ajv.addSchema({ ...doc, $id: 'spec' } as unknown as object);
const schemaName = (op: Operation, status: number): string | undefined => { const d = op.responses[String(status)]; if (!d) return undefined; const c = d.$ref ? doc.components.responses[d.$ref.split('/').pop()!].content : d.content; return c?.['application/json'].schema.$ref.split('/').pop(); };

const SECRET = 'SECRETO-DEL-GATEWAY'; const HOLD = '8d0c6f4e-2b1a-4c3d-9e7f-5a6b7c8d9e0f'; const IDEM = '3f1c2a9e-5d1b-4c0e-9b6a-1a2b3c4d5e6f';
const hold = { holdId: HOLD, status: 'HELD', expiresAt: '2026-12-01T12:15:00Z', ttlMinutes: 15, lockedPrice: { currency: 'USD', total: '120.00' } };
const holdStatus = { holdId: HOLD, status: 'HELD', remainingSeconds: 540, lockedPrice: { currency: 'USD', total: '120.00' } };
const passenger = { passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez', documentType: 'NATIONAL_ID', documentNumber: '1712345678', nationality: 'EC', birthDate: '1990-05-20', gender: 'F', contact: { email: 'ana@example.com', phone: '+593987654321' } };
const booking = { bookingId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', pnr: 'XK7P2Q', status: 'CONFIRMED', grandTotal: { currency: 'USD', total: '120.00' }, createdAt: '2026-12-01T12:01:00Z', holdId: HOLD, passengers: [passenger] };
const seatMap = { segmentId: 's1', cabins: [{ cabinClass: 'ECONOMY', rows: [{ rowNumber: 1, seats: [{ seatNumber: '1A', status: 'AVAILABLE', characteristics: [] }] }] }] };

interface Route { key: string; operation: string; method: 'get' | 'post' | 'delete'; path: string; effect: boolean; gatewayPath: RegExp; success: number; good: unknown; body?: unknown; degrades?: boolean }
const ROUTES: Route[] = [
  { key: 'E04 mapas', operation: 'GET /mobile/v1/offers/{offerId}/seatmaps', method: 'get', path: '/mobile/v1/offers/o1/seatmaps?segmentIds=s1', effect: false, gatewayPath: /\/seatmap$/, success: 200, good: seatMap, degrades: true },
  { key: 'E08 retención', operation: 'POST /mobile/v1/holds', method: 'post', path: '/mobile/v1/holds', effect: true, gatewayPath: /\/offers\/hold$/, success: 201, good: hold, body: { offerId: 'o1', selections: [{ itineraryId: 'i1', cabinClass: 'ECONOMY', fareBrand: 'BASIC' }], passengers: { adults: 1 } } },
  { key: 'E09 estado', operation: 'GET /mobile/v1/holds/{holdId}', method: 'get', path: `/mobile/v1/holds/${HOLD}`, effect: false, gatewayPath: /\/offers\/hold\/[0-9a-f-]{36}$/, success: 200, good: holdStatus },
  { key: 'E10 liberar', operation: 'DELETE /mobile/v1/holds/{holdId}', method: 'delete', path: `/mobile/v1/holds/${HOLD}`, effect: true, gatewayPath: /\/offers\/hold\/[0-9a-f-]{36}$/, success: 204, good: undefined },
  { key: 'E11 compra', operation: 'POST /mobile/v1/bookings', method: 'post', path: '/mobile/v1/bookings', effect: true, gatewayPath: /\/bookings$/, success: 201, good: booking, body: { holdId: HOLD, passengers: [passenger] } }
];

let server: Server; let port = 0; let behavior: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>; let target = 0;
const sockets = new Set<Socket>(); let received: string[] = [];
const MAX = 2048; const TIMEOUT = 400;
const json = (res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(body); };
beforeAll(async () => {
  server = createServer((req, res) => { received.push(`${req.method} ${req.url}`); void Promise.resolve(behavior(req, res)).catch(() => res.destroy()); });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)); port = (server.address() as AddressInfo).port; target = port;
});
afterEach(() => { for (const socket of sockets) socket.destroy(); });
afterAll(async () => { for (const socket of sockets) socket.destroy(); await new Promise<void>((resolve) => server.close(() => resolve())); });

const apps: Array<{ close(): Promise<void> }> = []; afterAll(async () => { await Promise.all(apps.map((a) => a.close())); });
async function make(): Promise<Awaited<ReturnType<typeof createApp>>> {
  const config = { ...baseConfig, gatewayTimeoutMs: TIMEOUT, gatewayColdTimeoutMs: TIMEOUT, rateLimitPublicPerMin: 100000, rateLimitAuthPerMin: 100000 };
  const clock = new FakeClock(); const telemetry = new NoopTelemetry();
  const real = new HttpGateway('http://127.0.0.1:1', ((url: URL | string, init?: RequestInit) => fetch(String(url).replace('127.0.0.1:1', `127.0.0.1:${target}`), init)) as typeof fetch, MAX);
  const client = new GatewayClient(real, { timeoutMs: TIMEOUT, coldTimeoutMs: TIMEOUT, coldAfterMs: config.gatewayColdAfterMs }, clock, telemetry);
  const service = new MobileService(client, { minAppVersion: '0.1.0', envName: 'test', checkIn: { openHours: 48, closeMinutes: 60 }, testPaymentScenarios: false }, clock, config.healthDeepTimeoutMs);
  const app = await createApp({ config, service, bookings: new BookingsService(client, clock), gateway: client, verifier, logger: new MemoryLogger(), limiter: new RateLimiter(() => clock.now()), telemetry, clock }); await app.init(); apps.push(app); return app;
}
async function hit(app: Awaited<ReturnType<typeof createApp>>, route: Route): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, string> }> {
  const http = request(app.getHttpServer()); const base = route.method === 'get' ? http.get(route.path) : route.method === 'delete' ? http.delete(route.path) : http.post(route.path).send(route.body as object);
  const res = await base.set('X-Device-Fingerprint', 'device-fingerprint-0001').set('Authorization', 'Bearer good').set('Idempotency-Key', IDEM);
  return { status: res.status, body: res.body as Record<string, unknown>, headers: res.headers as Record<string, string> };
}
const goodBehavior = (route: Route) => (_q: IncomingMessage, res: ServerResponse): void => { if (_q.url?.endsWith('/health')) { json(res, 200, '{"status":"HEALTHY"}'); return; } if (route.success === 204) { res.writeHead(204); res.end(); return; } json(res, route.success, JSON.stringify(route.good)); };
function declared(route: Route, seen: { status: number; body: Record<string, unknown> }): void {
  const entry = Object.entries(doc.paths).flatMap(([p, ms]) => Object.entries(ms).map(([m, op]) => ({ key: `${m.toUpperCase()} ${p}`, op }))).find((o) => o.key === route.operation)!;
  expect({ status: seen.status, declared: Boolean(entry.op.responses[String(seen.status)]) }).toEqual({ status: seen.status, declared: true });
  const validate = ajv.getSchema(`spec#/components/schemas/${schemaName(entry.op, seen.status)!}`)!; expect({ valid: validate(seen.body), errors: validate.errors }).toEqual({ valid: true, errors: null });
  expect(JSON.stringify(seen.body)).not.toContain(SECRET);
}

interface Hostile { name: string; behavior: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }
const HOSTILE: Hostile[] = [
  { name: '101 sin cambio de protocolo y cierre', behavior: (req) => { req.socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: close\r\n\r\n'); } },
  { name: '302 con Location', behavior: (_q, res) => { res.writeHead(302, { Location: `http://interno.invalid/${SECRET}` }); res.end(); } },
  { name: '200 con el cuerpo cortado y retenido hasta agotar el plazo', behavior: (_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '900' }); res.write('{"holdId":"8d0c6f4e'); } },
  { name: 'cabeceras lentas', behavior: async (_q, res) => { await new Promise((r) => setTimeout(r, TIMEOUT * 3)); json(res, 200, '{}'); } },
  { name: 'JSON inválido', behavior: (_q, res) => json(res, 200, `{"x": ${SECRET}`) },
  { name: 'Content-Type incorrecto', behavior: (_q, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<b>${SECRET}</b>`); } },
  { name: 'cuerpo vacío con 200', behavior: (_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(); } },
  { name: 'cuerpo enorme', behavior: (_q, res) => json(res, 200, JSON.stringify({ pad: SECRET.repeat(500) })) },
  { name: 'conexión cerrada a mitad del cuerpo', behavior: (_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '900' }); res.write('{"x"'); setTimeout(() => res.socket?.destroy(), 20); } },
  { name: 'conexión cerrada sin responder', behavior: (req) => { req.socket.destroy(); } },
  { name: '200 con un array', behavior: (_q, res) => json(res, 200, '[]') },
  { name: '200 con null', behavior: (_q, res) => json(res, 200, 'null') },
  { name: '500 con detalle interno', behavior: (_q, res) => json(res, 500, JSON.stringify({ code: SECRET, detail: SECRET })) },
  { name: '501', behavior: (_q, res) => json(res, 501, '{}') },
  { name: '503 de Render (HTML)', behavior: (_q, res) => { res.writeHead(503, { 'Content-Type': 'text/html' }); res.end(`<html>${SECRET}</html>`); } },
  { name: '408', behavior: (_q, res) => json(res, 408, '{}') },
  { name: 'protocolo HTTP inválido', behavior: (req) => { req.socket.end(`NO-ES-HTTP ${SECRET}\r\n\r\n`); } }
];

describe('M2 adaptador HTTP real: operaciones de la compra', () => {
  for (const route of ROUTES) describe(route.key, () => {
    it('respuesta correcta (frío y activo)', async () => {
      behavior = goodBehavior(route); const app = await make();
      for (const mode of ['frío', 'activo']) { const seen = await hit(app, route); expect({ mode, status: seen.status }).toEqual({ mode, status: 200 }); declared(route, seen); }
    });
    for (const c of HOSTILE) for (const mode of ['cold', 'active'] as const) it(`${c.name} — Gateway ${mode === 'cold' ? 'frío' : 'activo'}`, async () => {
      const app = await make();
      if (mode === 'active') { behavior = goodBehavior(route); expect((await hit(app, route)).status).toBe(200); }
      behavior = c.behavior; received = []; const seen = await hit(app, route); declared(route, seen);
      if (route.degrades) { // E04: una parte fallida NUNCA tumba la respuesta (la compra no exige asiento), salvo que la propia respuesta sea inválida
        expect(seen.status).toBe(200); expect(seen.body.degraded).toHaveLength(1); expect((seen.body.data as { seatMaps: unknown[] }).seatMaps).toEqual([{ segmentId: 's1' }]); return;
      }
      expect([502, 503, 504]).toContain(seen.status);
      // Con el Gateway frío que no despierta, una operación con efectos NO se envía (seguro de reintentar).
      if (route.effect && mode === 'cold' && seen.status === 503) expect(received.filter((r) => route.gatewayPath.test(r.split(' ')[1]) && !r.endsWith('/health'))).toEqual([]);
    });
    if (route.effect) it('Gateway frío que SÍ despierta: despierta primero (GET health) y solo entonces envía la operación', async () => {
      behavior = goodBehavior(route); received = []; const app = await make(); expect((await hit(app, route)).status).toBe(200);
      expect(received.map((r) => r.split(' ')[0] + ' ' + r.split('/').slice(-1)[0].toUpperCase())[0]).toBe('GET HEALTH'); expect(received).toHaveLength(2);
    });
  });
  it('E08 y E11: 409 IDEMPOTENCY_KEY_REUSED conserva el Retry-After del Gateway (en curso) o lo descarta (otros datos)', async () => {
    for (const route of [ROUTES[1], ROUTES[4]]) for (const [retryAfter, expected] of [['5', 5], [undefined, null]] as const) {
      behavior = (q, res) => (q.url?.endsWith('/health') ? json(res, 200, '{}') : json(res, 409, JSON.stringify({ code: 'IDEMPOTENCY_KEY_REUSED', detail: SECRET }), retryAfter ? { 'Retry-After': retryAfter } : {}));
      const app = await make(); const seen = await hit(app, route); const error = (seen.body as { error: { code: string; retryAfterSeconds: number | null } }).error;
      expect({ route: route.key, status: seen.status, code: error.code, retryAfterSeconds: error.retryAfterSeconds }).toEqual({ route: route.key, status: 409, code: 'IDEMPOTENCY_KEY_REUSED', retryAfterSeconds: expected }); declared(route, seen);
    }
  });
  it('E10: un 200 con cuerpo en vez del 204 que declara el Gateway es 502 (el conjunto de éxitos es exacto)', async () => {
    behavior = (q, res) => (q.url?.endsWith('/health') ? json(res, 200, '{}') : json(res, 200, '{}')); const app = await make();
    const seen = await hit(app, ROUTES[3]); expect(seen.status).toBe(502); declared(ROUTES[3], seen);
  });
  it('E11: 202 pendiente → outcome PENDING con el adaptador real', async () => {
    behavior = (q, res) => (q.url?.endsWith('/health') ? json(res, 200, '{}') : json(res, 202, JSON.stringify({ ...booking, status: 'TICKET_ISSUING' }))); const app = await make();
    const seen = await hit(app, ROUTES[4]); expect(seen.status).toBe(200); expect(seen.body.outcome).toBe('PENDING'); declared(ROUTES[4], seen);
  });
});
