/* global beforeAll, afterAll, process */
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import { JsonOperationLogger } from '../src/infrastructure/logging/operation-logger';

const entry = { operation: 'reservas.crear', domain: 'reservas', outcome: 'ok' as const, grpcCode: 0, catalogCode: null, latencyMs: 12, correlationId: 'corr-1' };

describe('TEL-U4 (ESB) JsonOperationLogger', () => {
  const previousName = process.env.OTEL_SERVICE_NAME;
  beforeAll(() => { delete process.env.OTEL_SERVICE_NAME; context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
  afterAll(() => { context.disable(); if (previousName !== undefined) process.env.OTEL_SERVICE_NAME = previousName; });

  it('conserva los campos actuales y agrega los del contrato; sin span activo no hay campos de traza', () => {
    const lines: string[] = [];
    new JsonOperationLogger((line) => lines.push(line)).record(entry);
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(parsed).toMatchObject({ severity: 'INFO', message: 'esb operation', ...entry, service: 'fp-esb', status: 'ok', latency_ms: 12, correlation_id: 'corr-1' });
    expect(parsed).not.toHaveProperty('trace_id');
  });
  it('con span activo agrega trace_id, span_id y trace_flags (mixin)', () => {
    const lines: string[] = [];
    const span = new BasicTracerProvider().getTracer('t').startSpan('s');
    context.with(trace.setSpan(context.active(), span), () => new JsonOperationLogger((line) => lines.push(line)).record({ ...entry, outcome: 'error' }));
    expect(JSON.parse(lines[0])).toMatchObject({ severity: 'WARNING', status: 'error', trace_id: span.spanContext().traceId, span_id: span.spanContext().spanId, trace_flags: '01' });
  });
});
