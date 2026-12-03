/* global require, __dirname, fetch, beforeAll, afterAll, Buffer, setTimeout, clearTimeout */
// F12d-1 · T12. Procesos reales (Express, undici, gRPC y Prisma contra el Postgres local) con el arranque de telemetría de `shared`,
// un receptor OTLP/HTTP JSON falso dentro de la prueba y sin Docker. Cubre TEL-I1, I3, I4, I5, I6 e I7.
// Falla rápido si falta DATABASE_URL (microservices/pricing-service/.env) y cierra todos los procesos en afterAll aunque beforeAll falle.
//
// SUITE OPCIONAL: solo corre con RUN_TELEMETRY_E2E=true (como RUN_GATEWAY_REAL en platform/api-gateway/test/e2e/real-stack.e2e.spec.ts);
// sin la variable se salta, así Web CI (clon limpio, sin .env ni dist) no la ejecuta.
// Requisitos:
//  - los .env de los servicios que levanta (p. ej. microservices/pricing-service/.env con DATABASE_URL), que no existen en un clon limpio;
//  - Postgres local en marcha;
//  - build previo del Gateway (TEL-I3 carga platform/api-gateway/dist/src/v2/stock/stock-sync.js).
// Comando exacto (PowerShell, desde la raíz):
//   npm run build -w @flight-platform/api-gateway
//   $env:RUN_TELEMETRY_E2E='true'; npx jest packages/shared/test/integration/telemetry-e2e.spec.ts --runInBand; Remove-Item Env:RUN_TELEMETRY_E2E
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadSync } from '@grpc/proto-loader';
import { Server, ServerCredentials, loadPackageDefinition, type ServerUnaryCall, type sendUnaryData } from '@grpc/grpc-js';
import { DEFAULT_PROPAGATE_TO, type TelemetryEnv } from '../../src/telemetry/config';
import { createOriginMatcher } from '../../src/telemetry/origins';
import { ALLOWED_ATTRIBUTES } from '../../src/telemetry/processors';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { startReceiver } = require('../../../../scripts/local-platform/otlp-receiver.cjs') as { startReceiver: () => Promise<Receiver> };
interface FlatSpan { service: string; resource: Record<string, unknown>; traceId: string; spanId: string; parentSpanId?: string; name: string; kind: number; attrs: Record<string, unknown>; status: { code?: number; message?: string }; links: Array<{ traceId: string; spanId: string }>; events: Array<{ name: string; attrs: Record<string, unknown> }> }
interface Receiver { port: number; spans(): FlatSpan[]; raw(): string[]; requests(): number; clear(): void; close(): Promise<void> }
interface Fixture { child: ChildProcess; port: number; info: { port: number; shutdownMs?: number } }

const describeE2e = process.env.RUN_TELEMETRY_E2E === 'true' ? describe : describe.skip;

jest.setTimeout(120_000);
const FIXTURES = join(__dirname, '..', 'fixtures', 'telemetry');
const children: ChildProcess[] = [];
const SEED = { email: 'ana.perez@example.com', firstName: 'Ana', lastName: 'Pérez', documentNumber: 'DOC99887766', phone: '+5491155550101', pnr: 'PNRQ7Z9X', ownerId: 'owner-8d41c7', paymentReference: 'PAY-REF-5521', token: 'secret-token-xyz', agent: 'AgenteSecreto/9.9' };
const EXTERNAL_TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';

const cleanEnv = (): TelemetryEnv => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(OTEL_|TELEMETRY_|FP_TRACE_)/.test(key)) delete env[key];
  return env;
};

function launch(name: string, env: TelemetryEnv): Promise<Fixture> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(FIXTURES, `${name}.cjs`)], { env: { ...cleanEnv(), ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    children.push(child);
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`${name}: no arrancó a tiempo. ${stderr}`)), 30_000);
    child.stderr!.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.stdout!.once('data', (chunk: Buffer) => { clearTimeout(timer); const info = JSON.parse(chunk.toString().split('\n')[0]) as Fixture['info']; resolve({ child, port: info.port, info }); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`${name} terminó con código ${code}. ${stderr.slice(0, 300)}`)); });
  });
}

interface Stack { gateway: Fixture; esb: Fixture; service: Fixture }
async function startStack(telemetry: TelemetryEnv): Promise<Stack> {
  const shared = { ...telemetry, FP_TRACE_PROPAGATE_TO: '127.0.0.1' };
  const service = await launch('service', { ...shared, OTEL_SERVICE_NAME: 'fp-inventory' });
  const esb = await launch('esb', { ...shared, OTEL_SERVICE_NAME: 'fp-esb', SERVICE_ADDR: `127.0.0.1:${service.port}` });
  const gateway = await launch('gateway', { ...shared, OTEL_SERVICE_NAME: 'fp-gateway', ESB_URL: `http://127.0.0.1:${esb.port}` });
  return { gateway, esb, service };
}

const stop = async (...fixtures: Fixture[]): Promise<void> => {
  await Promise.all(fixtures.map((fixture) => new Promise<void>((resolve) => { if (fixture.child.exitCode !== null || fixture.child.signalCode !== null) return resolve(); fixture.child.once('exit', () => resolve()); fixture.child.kill('SIGTERM'); setTimeout(() => { fixture.child.kill('SIGKILL'); }, 5000).unref(); })));
};

async function purchase(gateway: Fixture, operation = 'reservas.crear', correlationId = 'corr-i1-0001', external = true) {
  const started = Date.now();
  const response = await fetch(`http://127.0.0.1:${gateway.port}/api/v2/vuelos/bookings/${SEED.pnr}?op=${operation}&email=${encodeURIComponent(SEED.email)}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-correlation-id': correlationId, 'x-user-id': SEED.ownerId, authorization: `Bearer ${SEED.token}`, 'user-agent': SEED.agent,
      ...(external ? { traceparent: `00-${EXTERNAL_TRACE}-00f067aa0ba902b7-01` } : {})
    },
    body: JSON.stringify({ email: SEED.email, firstName: SEED.firstName, lastName: SEED.lastName, documentNumber: SEED.documentNumber, phone: SEED.phone, ownerId: SEED.ownerId, paymentReference: SEED.paymentReference })
  });
  const body = await response.json() as Record<string, unknown>;
  const headers = [...response.headers.keys()].sort();
  return { status: response.status, headers, correlation: response.headers.get('x-correlation-id'), body, ms: Date.now() - started };
}

async function waitFor(check: () => boolean, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (check()) return; await sleep(200); }
  throw new Error('tiempo de espera agotado');
}
const ancestors = (span: FlatSpan, all: FlatSpan[]): FlatSpan[] => {
  const chain: FlatSpan[] = []; let current: FlatSpan | undefined = span;
  while (current?.parentSpanId) { current = all.find((candidate) => candidate.spanId === current!.parentSpanId); if (current) chain.push(current); }
  return chain;
};

let receiver: Receiver;
const lab = (): TelemetryEnv => ({ TELEMETRY_TARGET: 'lab', OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${receiver.port}`, OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json' });
const observed: { on?: Awaited<ReturnType<typeof purchase>>; failOn?: Awaited<ReturnType<typeof purchase>> } = {};

beforeAll(async () => { receiver = await startReceiver(); });
afterAll(async () => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  await receiver?.close();
});

describeE2e('TEL-I1 una compra es una sola traza (Gateway → ESB → servicio gRPC → Prisma) y TEL-I5 privacidad', () => {
  let stack: Stack;
  beforeAll(async () => {
    stack = await startStack(lab());
    observed.on = await purchase(stack.gateway);
    observed.failOn = await purchase(stack.gateway, 'fail', 'corr-i1-fail', false);
    await waitFor(() => ['fp-gateway', 'fp-esb', 'fp-inventory'].every((service) => receiver.spans().some((span) => span.service === service && span.name.startsWith('prisma:') || span.service === service && service !== 'fp-inventory')));
    await sleep(1500);
  });
  afterAll(async () => { if (stack) await stop(stack.gateway, stack.esb, stack.service); });

  const trace = (correlation: string): FlatSpan[] => {
    const root = receiver.spans().find((span) => span.service === 'fp-gateway' && span.kind === 2 && span.attrs['fp.correlation_id'] === correlation)!;
    return receiver.spans().filter((span) => span.traceId === root.traceId);
  };

  it('un solo trace_id en los tres procesos, con la jerarquía SERVER/CLIENT correcta y spans de Prisma', () => {
    const spans = trace('corr-i1-0001');
    const gatewayServer = spans.find((span) => span.service === 'fp-gateway' && span.kind === 2)!;
    expect(gatewayServer.parentSpanId).toBeUndefined();
    expect(new Set(spans.map((span) => span.service))).toEqual(new Set(['fp-gateway', 'fp-esb', 'fp-inventory']));
    const esbServer = spans.find((span) => span.service === 'fp-esb' && span.kind === 2 && span.attrs['http.route'])!;
    const gatewayClient = spans.find((span) => span.spanId === esbServer.parentSpanId)!;
    expect(gatewayClient).toMatchObject({ service: 'fp-gateway', kind: 3 });
    expect(ancestors(gatewayClient, spans).map((span) => span.spanId)).toContain(gatewayServer.spanId);
    const serviceServer = spans.find((span) => span.service === 'fp-inventory' && span.kind === 2 && span.attrs['rpc.system'] === 'grpc')!;
    const esbClient = spans.find((span) => span.spanId === serviceServer.parentSpanId)!;
    expect(esbClient).toMatchObject({ service: 'fp-esb', kind: 3 });
    expect(ancestors(esbClient, spans).map((span) => span.spanId)).toContain(esbServer.spanId);
    const prisma = spans.filter((span) => span.service === 'fp-inventory' && span.name.startsWith('prisma:'));
    expect(prisma.length).toBeGreaterThan(0);
    for (const span of prisma) expect(ancestors(span, spans).map((ancestor) => ancestor.spanId)).toContain(serviceServer.spanId);
    // Solo la operación y db_query (T2): sin serialize, connection ni demás.
    expect(prisma.every((span) => /^prisma:(client:operation|engine:db_query)$/.test(span.name))).toBe(true);
    expect(prisma.some((span) => span.name === 'prisma:client:operation' && span.attrs['db.operation.name'] === 'queryRaw')).toBe(true);
  });

  it('el traceparent externo no es padre: la traza es nueva y el contexto externo queda como enlace (D-4); fp.correlation_id y fp.cold_start (T6)', () => {
    const spans = trace('corr-i1-0001');
    const gatewayServer = spans.find((span) => span.service === 'fp-gateway' && span.kind === 2)!;
    expect(gatewayServer.traceId).not.toBe(EXTERNAL_TRACE);
    expect(gatewayServer.links).toEqual([{ traceId: EXTERNAL_TRACE, spanId: '00f067aa0ba902b7' }]);
    expect(gatewayServer.attrs['fp.cold_start']).toBe(true);
    const esbServer = spans.find((span) => span.service === 'fp-esb' && span.kind === 2 && span.attrs['http.route'])!;
    expect(esbServer.attrs['fp.correlation_id']).toBe('corr-i1-0001');
    expect(gatewayServer.attrs['fp.correlation_id']).toBe('corr-i1-0001');
    const second = receiver.spans().filter((span) => span.service === 'fp-gateway' && span.kind === 2 && span.attrs['fp.cold_start']);
    expect(second).toHaveLength(1);
  });

  it('el nombre del span usa la ruta plantilla y los recursos llevan service.name único', () => {
    const spans = receiver.spans();
    expect(spans.some((span) => span.name === 'POST /api/v2/vuelos/bookings/:id')).toBe(true);
    expect(spans.some((span) => span.name === 'POST /internal/v1/operations/:operation')).toBe(true);
    expect(new Set(spans.map((span) => span.resource['service.name']))).toEqual(new Set(['fp-gateway', 'fp-esb', 'fp-inventory']));
    expect(spans.every((span) => span.resource['deployment.environment.name'] === 'local')).toBe(true);
  });

  it('T7: ningún span lleva la ruta comodín /{*path} (capas de Nest) y el SERVER conserva la ruta plantilla real', () => {
    expect(receiver.raw().join('\n')).not.toContain('{*path}');
    for (const span of receiver.spans()) expect(span.name).not.toMatch(/\{\*path\}/); // los `request handler - <ruta plantilla real>` sí pueden existir
    const server = receiver.spans().find((span) => span.service === 'fp-gateway' && span.kind === 2 && span.attrs['fp.correlation_id'] === 'corr-i1-0001')!;
    expect(server.attrs['http.route']).toBe('/api/v2/vuelos/bookings/:id');
    expect(server.name).toBe('POST /api/v2/vuelos/bookings/:id');
  });

  it('TEL-I5: ningún dato personal (correo, nombres, documento, teléfono, PNR, ownerId, pago, token, user-agent) aparece en lo exportado', () => {
    expect(receiver.spans().length).toBeGreaterThan(5);
    const everything = receiver.raw().join('\n');
    for (const [name, value] of Object.entries(SEED)) expect({ name, found: everything.includes(value) }).toEqual({ name, found: false });
    for (const span of receiver.spans()) {
      for (const key of Object.keys(span.attrs)) expect({ key, allowed: ALLOWED_ATTRIBUTES.has(key) }).toEqual({ key, allowed: true });
      for (const event of span.events) expect(Object.keys(event.attrs).every((key) => key === 'exception.type')).toBe(true);
      expect(span.status.message).toBeUndefined();
    }
    const failing = trace('corr-i1-fail');
    expect(failing.some((span) => span.events.some((event) => event.name === 'exception' && event.attrs['exception.type'] === 'Error'))).toBe(true);
  });
});

describeE2e('TEL-I6 OTEL_SDK_DISABLED y sin TELEMETRY_TARGET; TEL-I4 mismas respuestas con telemetría apagada y encendida', () => {
  it.each([['sin TELEMETRY_TARGET', {}], ['OTEL_SDK_DISABLED=true', { ...lab_(), OTEL_SDK_DISABLED: 'true' }]])('%s: sin spans y respuestas idénticas a las de la telemetría encendida', async (_name, env) => {
    const before = receiver.requests();
    const stack = await startStack(env as TelemetryEnv);
    try {
      const ok = await purchase(stack.gateway);
      const failed = await purchase(stack.gateway, 'fail', 'corr-i1-fail', false);
      await sleep(2500);
      expect(receiver.requests()).toBe(before);
      expect({ status: ok.status, headers: ok.headers, correlation: ok.correlation, body: ok.body }).toEqual({ status: observed.on!.status, headers: observed.on!.headers, correlation: observed.on!.correlation, body: observed.on!.body });
      expect({ status: failed.status, headers: failed.headers, body: failed.body }).toEqual({ status: observed.failOn!.status, headers: observed.failOn!.headers, body: observed.failOn!.body });
      expect(ok.headers).not.toEqual(expect.arrayContaining(['traceparent', 'tracestate', 'baggage', 'x-fp-traceparent']));
    } finally { await stop(stack.gateway, stack.esb, stack.service); }
  });
});

describeE2e('TEL-I7 exportador caído', () => {
  it('las peticiones responden igual y rápido, y el cierre vacía dentro de su tope', async () => {
    const stack = await startStack({ TELEMETRY_TARGET: 'lab', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:1', OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json' });
    try {
      await purchase(stack.gateway); // calienta (primera conexión gRPC y Prisma)
      const runs = [] as Awaited<ReturnType<typeof purchase>>[];
      for (let index = 0; index < 5; index += 1) runs.push(await purchase(stack.gateway));
      for (const run of runs) { expect({ status: run.status, headers: run.headers, body: run.body }).toEqual({ status: observed.on!.status, headers: observed.on!.headers, body: observed.on!.body }); expect(run.ms).toBeLessThan(2000); }
    } finally { await stop(stack.gateway, stack.esb, stack.service); }
  });

  it('el cierre ordenado (shutdownTelemetry) no supera su tope aunque el exportador esté caído', async () => {
    const flush = await launch('flush', { TELEMETRY_TARGET: 'lab', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:1', OTEL_SERVICE_NAME: 'fp-test' });
    expect(flush.info.shutdownMs).toBeLessThan(3000);
  });
});

function lab_(): TelemetryEnv { return { TELEMETRY_TARGET: 'lab', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:1', OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json' }; }

describeE2e('TEL-I3 hacia Booking no sale ninguna cabecera de traza', () => {
  const FORBIDDEN = /^(traceparent|tracestate|baggage|x-fp-.*)$/;
  const BODY = JSON.stringify({ specversion: '1.0', id: 'evt-vue-1', type: 'booking.confirmed', data: { reference: 'ABC' } });
  const SIGNATURE = 'sha256=0f0e0d0c0b0a09080706050403020100';
  const received: { subscriber: Array<{ headers: Record<string, string | string[] | undefined>; body: string }>; stock: Array<Record<string, unknown>>; payments: Array<{ headers: Record<string, string | string[] | undefined>; url: string }> } = { subscriber: [], stock: [], payments: [] };
  let subscriber: http.Server; let stock: Server; let paymentsApi: http.Server; let subscriberPort = 0; let stockPort = 0; let paymentsPort = 0;

  beforeAll(async () => {
    // API de pagos de Booking SIMULADA (T14): responde CAPTURED por 10.00 USD.
    paymentsApi = http.createServer((request, response) => {
      received.payments.push({ headers: request.headers, url: request.url ?? '' });
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ status: 'CAPTURED', amount: 10, currency: 'USD' }));
    });
    await new Promise<void>((resolve) => paymentsApi.listen(0, '127.0.0.1', resolve));
    paymentsPort = (paymentsApi.address() as { port: number }).port;
    subscriber = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => { received.subscriber.push({ headers: request.headers, body: Buffer.concat(chunks).toString('utf8') }); response.writeHead(200); response.end(); });
    });
    await new Promise<void>((resolve) => subscriber.listen(0, '127.0.0.1', resolve));
    subscriberPort = (subscriber.address() as { port: number }).port;
    const definition = loadSync(join(__dirname, '../../../../contracts/proto/external/booking/inventory.proto'), { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
    const service = (loadPackageDefinition(definition) as unknown as { inventory: { InventoryStockService: { service: never } } }).inventory.InventoryStockService.service;
    stock = new Server();
    stock.addService(service, { PushStockUpdate: (call: ServerUnaryCall<unknown, unknown>, callback: sendUnaryData<unknown>) => { received.stock.push(call.metadata.getMap()); callback(null, { success: true, message: 'ok' }); } });
    stockPort = await new Promise<number>((resolve, reject) => stock.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (error, port) => (error ? reject(error) : resolve(port))));
  });
  afterAll(async () => {
    subscriber?.closeAllConnections(); paymentsApi?.closeAllConnections();
    await new Promise<void>((resolve) => { if (!subscriber) return resolve(); subscriber.close(() => resolve()); });
    await new Promise<void>((resolve) => { if (!paymentsApi) return resolve(); paymentsApi.close(() => resolve()); });
    stock?.forceShutdown();
  });

  const callOut = async (env: TelemetryEnv): Promise<void> => {
    const child = spawn(process.execPath, [join(FIXTURES, 'caller.cjs')], { env: { ...cleanEnv(), ...env, SUBSCRIBER_URL: `http://127.0.0.1:${subscriberPort}/webhook`, STOCK_URL: `127.0.0.1:${stockPort}`, PAYMENTS_URL: `http://127.0.0.1:${paymentsPort}`, WEBHOOK_BODY: BODY, WEBHOOK_SIGNATURE: SIGNATURE }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    children.push(child);
    let output = ''; let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
    if (code !== 0 || !output.includes('"done":true')) throw new Error(`caller falló (${code}): ${stderr.slice(0, 400)}`);
  };

  it('el POST del webhook y el stock gRPC salen sin cabeceras de traza, con el mismo cuerpo y la misma firma que sin telemetría', async () => {
    receiver.clear();
    await callOut({});
    await callOut({ ...lab(), OTEL_SERVICE_NAME: 'fp-gateway' });
    expect(received.subscriber).toHaveLength(2);
    expect(received.stock).toHaveLength(2);
    const [off, on] = received.subscriber;
    expect(on.body).toBe(BODY); expect(on.body).toBe(off.body);
    expect(on.headers['x-webhook-signature']).toBe(SIGNATURE); expect(on.headers['x-webhook-signature']).toBe(off.headers['x-webhook-signature']);
    expect(Object.keys(on.headers).sort()).toEqual(Object.keys(off.headers).sort());
    expect(Object.keys(on.headers).filter((name) => FORBIDDEN.test(name))).toEqual([]);
    const [stockOff, stockOn] = received.stock;
    expect(Object.keys(stockOn).sort()).toEqual(Object.keys(stockOff).sort());
    expect(Object.keys(stockOn).filter((name) => FORBIDDEN.test(name))).toEqual([]);
    expect(stockOn['x-api-key']).toBe('stock-key-de-prueba'); expect(stockOn['x-correlation-id']).toBe('corr-i3');
    // T14: la consulta de Reservation a la API de pagos de Booking sale idéntica a la de main, sin ninguna cabecera de traza.
    expect(received.payments).toHaveLength(2);
    const [payOff, payOn] = received.payments;
    expect(payOn.url).toBe('/pagos/PAY-I3'); expect(payOn.url).toBe(payOff.url);
    expect(Object.keys(payOn.headers).sort()).toEqual(Object.keys(payOff.headers).sort());
    expect(Object.keys(payOn.headers).filter((name) => FORBIDDEN.test(name))).toEqual([]);
    expect(payOn.headers['x-api-key']).toBe('pagos-key-de-prueba'); expect(payOn.headers.accept).toBe('application/json');
  });

  it('T14: FP_TRACE_PROPAGATE_TO por defecto nunca incluye el origen de BOOKING_PAYMENTS_BASE_URL, ni 127.0.0.1:18080', () => {
    const matches = createOriginMatcher(DEFAULT_PROPAGATE_TO);
    expect(matches('127.0.0.1', 18080)).toBe(false); expect(matches('localhost', 18080)).toBe(false);
    expect(matches('127.0.0.1', 4000)).toBe(true); // control: un origen propio sí coincide
  });

  it('los spans CLIENT hacia Booking existen solo localmente y no exportan su dirección', async () => {
    await waitFor(() => receiver.spans().some((span) => span.service === 'fp-gateway' && span.name === 'POST' && span.kind === 3 && !('server.address' in span.attrs)), 10_000);
    const outgoing = receiver.spans().filter((span) => span.service === 'fp-gateway' && span.kind === 3 && !String(span.name).includes('/internal'));
    expect(outgoing.length).toBeGreaterThan(0);
    expect(outgoing.every((span) => !('server.address' in span.attrs) && !('server.port' in span.attrs))).toBe(true);
  });

  // audit-58 H1: la supresión es por destino en el código; la lista FP_TRACE_PROPAGATE_TO no puede habilitar las salidas hacia Booking.
  // (Antes de H1 este caso verificaba que, con el suscriptor en la lista, `traceparent` y `x-fp-traceparent` SÍ estaban presentes; ahora deben estar ausentes. Es un endurecimiento.)
  it('H1: con FP_TRACE_PROPAGATE_TO apuntando al suscriptor, al stock gRPC y a la API de pagos, no sale ninguna cabecera de traza y todo lo demás queda igual', async () => {
    const webhookBefore = received.subscriber.length; const stockBefore = received.stock.length; const paymentsBefore = received.payments.length;
    await callOut({});
    await callOut({ ...lab(), OTEL_SERVICE_NAME: 'fp-gateway', FP_TRACE_PROPAGATE_TO: `127.0.0.1:${subscriberPort},127.0.0.1:${stockPort},127.0.0.1:${paymentsPort}` });
    const [off, on] = received.subscriber.slice(webhookBefore);
    expect(Object.keys(on.headers).filter((name) => FORBIDDEN.test(name))).toEqual([]);
    expect(on.headers.baggage).toBeUndefined();
    expect(on.body).toBe(BODY); expect(on.body).toBe(off.body);
    expect(on.headers['x-webhook-signature']).toBe(SIGNATURE); expect(on.headers['x-webhook-signature']).toBe(off.headers['x-webhook-signature']);
    expect(Object.keys(on.headers).sort()).toEqual(Object.keys(off.headers).sort());
    const [stockOff, stockOn] = received.stock.slice(stockBefore);
    expect(Object.keys(stockOn).filter((name) => FORBIDDEN.test(name))).toEqual([]);
    expect(Object.keys(stockOn).sort()).toEqual(Object.keys(stockOff).sort());
    expect(stockOn['x-api-key']).toBe('stock-key-de-prueba'); expect(stockOn['x-correlation-id']).toBe('corr-i3');
    const [payOff, payOn] = received.payments.slice(paymentsBefore);
    expect(Object.keys(payOn.headers).filter((name) => FORBIDDEN.test(name))).toEqual([]);
    expect(Object.keys(payOn.headers).sort()).toEqual(Object.keys(payOff.headers).sort());
    expect(payOn.url).toBe(payOff.url); expect(payOn.headers['x-api-key']).toBe('pagos-key-de-prueba');
  });
});
