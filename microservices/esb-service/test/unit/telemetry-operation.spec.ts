import { afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { context, ROOT_CONTEXT, SpanKind, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { ALLOWED_ATTRIBUTES } from '@flight-platform/shared/dist/src/telemetry/processors';
import { ExecuteOperation } from '../../src/application/execute-operation';
import { FakeInvoker, FakeProbe, grpcError, MemoryLogger } from './fakes';

// F12d2 T6: `esb.operacion <nombre>` con fp.operation, fp.domain, fp.outcome y fp.catalog_code (lo que ya registra el logger de operación).
const exporter = new InMemorySpanExporter();
beforeAll(() => { context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
beforeEach(() => { trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })); });
afterEach(() => { trace.disable(); });
const policy = { defaultMs: 5_000, orchestratedMs: 30_000, maxMs: 30_000 };
const ctx = { correlationId: 'c-1', ownerId: 'owner-1', role: 'customer' };
const spans = () => exporter.getFinishedSpans();

describe('F12d2 T6: operaciones del ESB', () => {
  it('una operación correcta abre `esb.operacion <nombre>` hija del SERVER, con operación, dominio y resultado', async () => {
    const logger = new MemoryLogger();
    const execute = new ExecuteOperation(new FakeInvoker(), new FakeProbe(), logger, policy);
    const server = trace.getTracer('t').startSpan('POST /internal/v1/operations/:operation', { kind: SpanKind.SERVER });
    await context.with(trace.setSpan(ROOT_CONTEXT, server), () => execute.execute({ operation: 'reservas.obtener', input: { bookingId: 'b' }, context: ctx }));
    server.end();
    const span = spans().find((item) => item.name === 'esb.operacion reservas.obtener')!;
    expect(span.parentSpanContext?.spanId).toBe(server.spanContext().spanId);
    expect(span.attributes).toEqual({ 'fp.operation': 'reservas.obtener', 'fp.domain': 'reservas', 'fp.outcome': 'ok' });
    expect(span.status.code).not.toBe(2);
    // Los mismos datos que el registro de la operación.
    expect(logger.entries[0]).toMatchObject({ operation: 'reservas.obtener', domain: 'reservas', outcome: 'ok' });
  });

  it('un error de negocio (4xx) lleva fp.outcome=error y el código del catálogo, sin marcar el span como fallo del servidor', async () => {
    const execute = new ExecuteOperation(new FakeInvoker(() => grpcError(5, 'NOT_FOUND')), new FakeProbe(), new MemoryLogger(), policy);
    const result = await execute.execute({ operation: 'reservas.obtener', input: {}, context: ctx });
    expect(result.ok).toBe(false);
    const span = spans()[0]!;
    expect(span.attributes['fp.outcome']).toBe('error');
    expect(span.attributes['fp.catalog_code']).toBe((result as { error: { catalogCode: string } }).error.catalogCode);
    expect(span.status.code).not.toBe(2);
  });

  it('un fallo del lado servidor (5xx) deja el span en error', async () => {
    const execute = new ExecuteOperation(new FakeInvoker(() => grpcError(14)), new FakeProbe(), new MemoryLogger(), policy);
    await execute.execute({ operation: 'reservas.obtener', input: {}, context: ctx });
    expect(spans()[0]?.status.code).toBe(2);
    expect(spans()[0]?.attributes['fp.outcome']).toBe('error');
  });

  it('una operación que no está en el catálogo no pone el texto del cliente en el nombre ni en los atributos', async () => {
    const execute = new ExecuteOperation(new FakeInvoker(), new FakeProbe(), new MemoryLogger(), policy);
    await execute.execute({ operation: 'reservas.obtener/../ana@correo.test', input: {}, context: ctx });
    const span = spans()[0]!;
    expect(span.name).toBe('esb.operacion desconocida');
    expect(JSON.stringify(span.attributes)).not.toContain('ana@');
    expect(span.attributes).toEqual({ 'fp.outcome': 'error' });
  });

  it('solo se usan atributos de la lista blanca', async () => {
    await new ExecuteOperation(new FakeInvoker(), new FakeProbe(), new MemoryLogger(), policy).execute({ operation: 'reservas.obtener', input: {}, context: ctx });
    for (const span of spans()) expect(Object.keys(span.attributes).filter((key) => !ALLOWED_ATTRIBUTES.has(key))).toEqual([]);
  });
});
