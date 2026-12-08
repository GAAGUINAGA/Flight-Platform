/* global process, fetch, setTimeout, beforeAll, afterAll */
import { type AddressInfo } from 'node:net';
import { Server } from 'node:http';
import { Metadata } from '@grpc/grpc-js';
import { type CallHandler, type ExecutionContext } from '@nestjs/common';
import express from 'express';
import pinoHttp from 'pino-http';
import type { Logger as PinoLogger } from 'pino';
import { lastValueFrom, of, throwError } from 'rxjs';
import { CONTRACT_LOG_FIELDS, InternalKeyInterceptor, PROCESS_SERVICE, type ProcessName } from '@flight-platform/shared'; // el mismo paquete (dist) que cargan los servicios: el contexto de la petición usa un Symbol por instancia del módulo
import { createLogger as ancillariesLogger } from '../../microservices/ancillaries-service/src/infrastructure/grpc/logger';
import { LoggingInterceptor as AncillariesInterceptor } from '../../microservices/ancillaries-service/src/infrastructure/grpc/filters';
import { createLogger as inventoryLogger } from '../../microservices/inventory-service/src/infrastructure/grpc/logger';
import { LoggingInterceptor as InventoryInterceptor } from '../../microservices/inventory-service/src/infrastructure/grpc/filters';
import { createLogger as operationsLogger } from '../../microservices/operations-service/src/infrastructure/grpc/logger';
import { LoggingInterceptor as OperationsInterceptor } from '../../microservices/operations-service/src/infrastructure/grpc/filters';
import { createLogger as pricingLogger } from '../../microservices/pricing-service/src/infrastructure/grpc/logger';
import { LoggingInterceptor as PricingInterceptor } from '../../microservices/pricing-service/src/infrastructure/grpc/filters';
import { createLogger as reservationLogger } from '../../microservices/reservation-service/src/infrastructure/grpc/logger';
import { LoggingInterceptor as ReservationInterceptor } from '../../microservices/reservation-service/src/infrastructure/grpc/filters';
import { createLogger as ticketingLogger } from '../../microservices/ticketing-service/src/infrastructure/grpc/logger';
import { TicketingLoggingInterceptor as TicketingInterceptor } from '../../microservices/ticketing-service/src/infrastructure/grpc/filters';
import { createLogger as webhooksLogger } from '../../microservices/webhooks-service/src/infrastructure/grpc/logger';
import { WebhooksLoggingInterceptor as WebhooksInterceptor } from '../../microservices/webhooks-service/src/infrastructure/grpc/filters';
import { ExecuteOperation } from '../../microservices/esb-service/src/application/execute-operation';
import { JsonOperationLogger } from '../../microservices/esb-service/src/infrastructure/logging/operation-logger';
import { FakeInvoker, FakeProbe, grpcError, testConfig } from '../../microservices/esb-service/test/unit/fakes';
import { createAuditLogger, PinoAuditLog } from '../../platform/graphql/src/infrastructure/audit-log';
import { gatewayPinoHttpOptions } from '../../platform/api-gateway/src/logging';

// Prueba de contrato de registros (audit-61 H1/H2; ADR-F12d1-07). Para CADA uno de los 10 procesos construye su registrador REAL de producción
// (la misma fábrica que usa su arranque), con el entorno de producción (sin OTEL_SERVICE_NAME ni TELEMETRY_TARGET), emite una operación exitosa y una
// fallida, y exige los 7 campos del contrato v2 §6 regla 4 en el nivel superior de la línea, no vacíos. No se inyecta ningún campo en el registrador.
type Line = Record<string, unknown>;
interface Outcome { ok: Line; error: Line }
const KEY = 'test-internal-key-0123456789-abcdef';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function sink(): { lines: Line[]; write: (chunk: string) => void } {
  const lines: Line[] = [];
  return { lines, write: (chunk: string) => { for (const part of chunk.split('\n')) if (part.trim()) lines.push(JSON.parse(part) as Line); } };
}

/** Un RPC por la cadena real de interceptores: `InternalKeyInterceptor` (arma el contexto desde la metadata) y luego el `LoggingInterceptor` del servicio. */
async function runRpc(make: (log: PinoLogger) => { intercept(context: ExecutionContext, next: CallHandler): ReturnType<CallHandler['handle']> }, createLogger: (destination: { write(chunk: string): void }) => PinoLogger): Promise<Outcome> {
  const out = sink();
  const interceptor = make(createLogger({ write: out.write }));
  const call = async (handler: CallHandler): Promise<void> => {
    const metadata = new Metadata(); metadata.set('x-internal-key', KEY); metadata.set('x-correlation-id', 'corr-contrato'); metadata.set('x-request-id', 'req-contrato');
    const context = { switchToRpc: () => ({ getContext: () => metadata, getData: () => ({}) }), getHandler: () => function getContractProbe() { /* nombre del RPC */ } } as unknown as ExecutionContext;
    await lastValueFrom(new InternalKeyInterceptor(KEY).intercept(context, { handle: () => of(null) } as CallHandler));
    await lastValueFrom(interceptor.intercept(context, handler)).catch(() => undefined);
  };
  await call({ handle: () => of({ ok: true }) } as CallHandler);
  await call({ handle: () => throwError(() => new Error('fallo de prueba')) } as CallHandler);
  const [ok, error] = out.lines.filter((line) => line.msg === 'rpc ok' || line.msg === 'rpc error');
  return { ok, error };
}

const grpcProcesses: Array<[ProcessName, () => Promise<Outcome>]> = [
  ['ancillaries', () => runRpc((log) => new AncillariesInterceptor(log), ancillariesLogger)],
  ['inventory', () => runRpc((log) => new InventoryInterceptor(log), inventoryLogger)],
  ['operations', () => runRpc((log) => new OperationsInterceptor(log), operationsLogger)],
  ['pricing', () => runRpc((log) => new PricingInterceptor(log), pricingLogger)],
  ['reservation', () => runRpc((log) => new ReservationInterceptor(log), reservationLogger)],
  ['ticketing', () => runRpc((log) => new TicketingInterceptor(log), ticketingLogger)],
  ['webhooks', () => runRpc((log) => new WebhooksInterceptor(log), webhooksLogger)]
];

async function runEsb(): Promise<Outcome> {
  const out = sink();
  const failing = { current: false };
  const execute = new ExecuteOperation(new FakeInvoker(() => (failing.current ? grpcError(14) : { ok: true })), new FakeProbe(), new JsonOperationLogger((line) => out.write(line)), testConfig().deadlines);
  const context = { correlationId: 'corr-contrato' };
  await execute.execute({ operation: 'vuelos.estado-vuelo', input: {}, context: { ...context, requestId: 'req-contrato' } });
  failing.current = true;
  await execute.execute({ operation: 'vuelos.estado-vuelo', input: {}, context }); // sin x-request-id: se genera uno
  return { ok: out.lines[0], error: out.lines[1] };
}

async function runGraphql(): Promise<Outcome> {
  const out = sink();
  const audit = new PinoAuditLog(createAuditLogger({ write: out.write }));
  audit.record({ correlationId: 'corr-contrato', requestId: 'req-contrato', status: 'ok', latencyMs: 4, responseStatus: 200, rootOperation: 'query:flights' }); // sin nombre de operación
  audit.record({ operationName: 'GetFlights', correlationId: 'corr-contrato', requestId: 'req-contrato', status: 'error', category: 'INTERNAL', code: 'INTERNAL_ERROR', httpStatus: 500, responseStatus: 500, latencyMs: 7 });
  return { ok: out.lines[0], error: out.lines[1] };
}

async function runGateway(): Promise<Outcome> {
  const out = sink();
  const app = express();
  app.use((_req, res, next) => { res.setHeader('X-Correlation-Id', 'corr-contrato'); next(); }); // como el middleware de createGatewayApp
  app.use(pinoHttp(gatewayPinoHttpOptions() as never, { write: out.write } as never));
  app.get('/api/v2/vuelos/bookings/:id', (_req, res) => { res.setHeader('X-Request-Id', 'req-contrato'); res.status(200).json({ ok: true }); });
  app.get('/api/v2/vuelos/falla', (_req, res) => { res.status(500).json({ ok: false }); }); // sin X-Request-Id: se genera uno
  const server: Server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await fetch(`${base}/api/v2/vuelos/bookings/abc123?x=1`, { headers: { Authorization: 'Bearer secreto' } });
    await fetch(`${base}/api/v2/vuelos/falla`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally { await new Promise((resolve) => server.close(resolve)); }
  return { ok: out.lines[0], error: out.lines[1] };
}

const all: Array<[ProcessName, () => Promise<Outcome>]> = [...grpcProcesses, ['esb', runEsb], ['graphql', runGraphql], ['gateway', runGateway]];

/** Campos del contrato que faltan o vienen vacíos o con tipo incorrecto; el nombre del proceso va en el resultado para que el fallo lo diga. */
function problems(processName: ProcessName, line: Line | undefined): { process: string; missing: string[] } {
  const missing: string[] = [];
  for (const field of CONTRACT_LOG_FIELDS) {
    const value = line?.[field];
    const valid = field === 'status' || field === 'latency_ms' ? typeof value === 'number' && Number.isFinite(value)
      : field === 'timestamp' ? typeof value === 'string' && ISO.test(value)
        : typeof value === 'string' && value.length > 0;
    if (!valid) missing.push(field);
  }
  return { process: processName, missing };
}

describe('Contrato de registros v2 §6 regla 4 en los 10 procesos (audit-61 H1/H2)', () => {
  const saved = { name: process.env.OTEL_SERVICE_NAME, target: process.env.TELEMETRY_TARGET };
  beforeAll(() => { delete process.env.OTEL_SERVICE_NAME; delete process.env.TELEMETRY_TARGET; });
  afterAll(() => { if (saved.name !== undefined) process.env.OTEL_SERVICE_NAME = saved.name; if (saved.target !== undefined) process.env.TELEMETRY_TARGET = saved.target; });

  it('cubre exactamente los 10 procesos', () => {
    expect(all.map(([name]) => name).sort()).toEqual(Object.keys(PROCESS_SERVICE).sort());
  });

  it.each(all)('%s: operación exitosa y fallida con los 7 campos, no vacíos, en el nivel superior', async (name, run) => {
    const { ok, error } = await run();
    expect(problems(name, ok)).toEqual({ process: name, missing: [] });
    expect(problems(name, error)).toEqual({ process: name, missing: [] });
    expect(ok.service).toBe(PROCESS_SERVICE[name]);
    expect(error.service).toBe(PROCESS_SERVICE[name]);
  });

  it.each(grpcProcesses)('%s: status es el código gRPC (0 en éxito, distinto de 0 en fallo) y request_id/correlation_id vienen de la metadata o se generan', async (name, run) => {
    const { ok, error } = await run();
    expect(ok).toMatchObject({ status: 0, operation: 'getContractProbe', correlation_id: 'corr-contrato', request_id: 'req-contrato' });
    expect(error.status).not.toBe(0);
    expect(error.operation).toBe('getContractProbe');
    void name;
  });

  it('ESB: status es el código HTTP; sin x-request-id se genera uno', async () => {
    const { ok, error } = await runEsb();
    expect(ok).toMatchObject({ status: 200, operation: 'vuelos.estado-vuelo', request_id: 'req-contrato', correlation_id: 'corr-contrato' });
    expect(error.status).toBe(503);
    expect(String(error.request_id)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('GraphQL: status es el código HTTP y una operación sin nombre usa <tipo>:<campo raíz>; el estado propio se conserva como outcome', async () => {
    const { ok, error } = await runGraphql();
    expect(ok).toMatchObject({ status: 200, operation: 'query:flights', outcome: 'ok' });
    expect(error).toMatchObject({ status: 500, operation: 'GetFlights', outcome: 'error' });
  });

  it('Gateway: operation es la ruta plantilla; correlation_id y request_id en el nivel superior sin duplicar claves', async () => {
    const { ok, error } = await runGateway();
    expect(ok).toMatchObject({ status: 200, operation: 'GET /api/v2/vuelos/bookings/:id', correlation_id: 'corr-contrato', request_id: 'req-contrato' });
    expect(error).toMatchObject({ status: 500, operation: 'GET /api/v2/vuelos/falla' });
    expect(String(error.request_id)).toMatch(/^[0-9a-f-]{36}$/);
    expect((ok.req as { headers: Record<string, unknown> }).headers.authorization).toBe('[REDACTED]'); // la redacción no cambia
  });

  it('Gateway (F12d2 T8, audit-64): la IP del cliente (cabeceras del proxy y dirección remota) queda como [REDACTED] en el registro real', async () => {
    const out = sink();
    const app = express();
    app.use(pinoHttp(gatewayPinoHttpOptions() as never, { write: out.write } as never));
    app.get('/api/v2/vuelos/ping', (_req, res) => { res.status(200).json({ ok: true }); });
    const server: Server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
    try {
      await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2/vuelos/ping`, { headers: { 'X-Forwarded-For': '203.0.113.7, 10.0.0.1', 'X-Real-IP': '203.0.113.8', 'True-Client-IP': '203.0.113.9', 'CF-Connecting-IP': '203.0.113.10', Forwarded: 'for=203.0.113.11;proto=https', 'User-Agent': 'prueba-ip' } });
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally { await new Promise((resolve) => server.close(resolve)); }
    const req = out.lines[0].req as { headers: Record<string, unknown>; remoteAddress: unknown };
    for (const header of ['x-forwarded-for', 'x-real-ip', 'true-client-ip', 'cf-connecting-ip', 'forwarded']) expect(req.headers[header]).toBe('[REDACTED]');
    expect(req.remoteAddress).toBe('[REDACTED]');
    // Ninguna IP del cliente en ningún campo. Solo se excluye la cabecera `host` (127.0.0.1:puerto): es la dirección del servidor, no del cliente.
    const { host, ...otherHeaders } = req.headers; expect(String(host)).toMatch(/^127\.0\.0\.1:\d+$/);
    const rest = out.lines.map((line) => ({ ...line, req: { ...(line.req as object), headers: otherHeaders } }));
    expect(JSON.stringify(rest)).not.toMatch(/203\.0\.113\.|127\.0\.0\.1|::1\b/);
    expect(req.headers['user-agent']).toBe('prueba-ip'); // solo se redactan las IP: el resto del registro no cambia
  });

  it('la redacción de datos personales y secretos no cambia en los registradores de pino', () => {
    const out = sink();
    ancillariesLogger({ write: out.write }).info({ email: 'a@b.c', authorization: 'Bearer x', nested: { documentNumber: '123', internalApiKey: 'k' } }, 'sonda');
    expect(out.lines[0]).toMatchObject({ email: '[REDACTED]', authorization: '[REDACTED]', nested: { documentNumber: '[REDACTED]', internalApiKey: '[REDACTED]' } });
    const ticketing = sink();
    ticketingLogger({ write: ticketing.write }).info({ request: { passengers: [{ firstName: 'Ana', contact: { email: 'a@b.c' } }] } }, 'sonda');
    expect(ticketing.lines[0]).toMatchObject({ request: { passengers: [{ firstName: '[REDACTED]', contact: { email: '[REDACTED]' } }] } });
  });
});
