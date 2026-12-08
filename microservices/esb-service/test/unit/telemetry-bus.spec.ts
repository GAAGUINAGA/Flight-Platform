import { Buffer } from 'node:buffer';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { context, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { AlwaysOffSampler, BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { currentTraceCarrier } from '@flight-platform/shared';
import { DEFAULT_EVENT_LIMITS, OutboxEventOperations } from '../../src/application/event-operations';
import type { EventBus, EventOutbox, NewOutboxEvent, OutboxRow, PublishReport } from '../../src/application/event-ports';
import { buildEnvelope } from '../../src/domain/events';
import { AmqpSession } from '../../src/infrastructure/events/amqp-event-bus';

// TEL-U5 (ingreso en la outbox) y publicador con exportador en memoria (F12d2 T1 y T2).
const NOW = new Date('2026-12-03T12:00:00.000Z');
const ID = '00000000-0000-4000-8000-000000000001';
const input = { ownerId: 'owner-1', payload: { eventId: ID, eventType: 'booking.confirmed', occurredAt: '2026-12-03T11:00:00.000Z', apiVersion: 'v1', data: { bookingId: 'b', pnr: 'ABC123' } } };

class MemoryOutbox implements EventOutbox {
  inserted: NewOutboxEvent[] = [];
  async insert(event: NewOutboxEvent): Promise<boolean> { this.inserted.push(event); return true; }
  async claim(): Promise<OutboxRow[]> { return this.inserted.splice(0).map((event, index) => ({ seq: index + 1, eventId: event.eventId, routingKey: event.routingKey, envelope: event.envelope, attempts: 1 })); }
  async markPublished(): Promise<void> { /* sin efecto */ }
  async release(): Promise<void> { /* sin efecto */ }
  async purgePublished(): Promise<number> { return 3; }
  async pendingCount(): Promise<number> { return 0; }
}

const exporter = new InMemorySpanExporter();
let provider: BasicTracerProvider;
beforeAll(() => { context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
beforeEach(() => {
  trace.disable(); exporter.reset();
  provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  trace.setGlobalTracerProvider(provider);
});
afterEach(() => { trace.disable(); });

const byName = (name: string): ReadableSpan => { const found = exporter.getFinishedSpans().find((span) => span.name === name); if (!found) throw new Error(`falta el span ${name}`); return found; };
const parentId = (span: ReadableSpan): string | undefined => span.parentSpanContext?.spanId;

/** Un contexto guardado como el que deja `create` al ingresar: el `traceparent` del span SERVER de la petición. */
function storedEnvelope(): { envelope: ReturnType<typeof buildEnvelope>; serverSpanId: string; traceId: string } {
  const server = trace.getTracer('t').startSpan('POST /operations', { kind: SpanKind.SERVER });
  const carrier = context.with(trace.setSpan(ROOT_CONTEXT, server), () => currentTraceCarrier());
  server.end();
  const envelope = buildEnvelope('owner-1', input.payload);
  envelope.traceparent = carrier!.traceparent;
  return { envelope, serverSpanId: server.spanContext().spanId, traceId: server.spanContext().traceId };
}

describe('TEL-U5: ingreso en la outbox (T1)', () => {
  it('con telemetría, el sobre trae un traceparent válido que apunta al span `create <eventType>`', async () => {
    const outbox = new MemoryOutbox();
    const ops = new OutboxEventOperations(outbox, {} as EventBus, DEFAULT_EVENT_LIMITS, () => NOW);
    const server = trace.getTracer('t').startSpan('POST /operations', { kind: SpanKind.SERVER });
    await context.with(trace.setSpan(ROOT_CONTEXT, server), () => ops.ingest(input));
    server.end();
    const create = byName('create booking.confirmed');
    expect(create.attributes).toEqual({ 'fp.event_type': 'booking.confirmed' });
    expect(parentId(create)).toBe(server.spanContext().spanId);
    expect(outbox.inserted[0]?.envelope.traceparent).toBe(`00-${create.spanContext().traceId}-${create.spanContext().spanId}-01`);
    expect(outbox.inserted[0]?.envelope.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });

  it('sin telemetría el sobre es idéntico al de main: mismas claves y valores, sin traceparent ni tracestate', async () => {
    trace.disable();
    const outbox = new MemoryOutbox();
    await new OutboxEventOperations(outbox, {} as EventBus, DEFAULT_EVENT_LIMITS, () => NOW).ingest(input);
    const envelope = outbox.inserted[0]!.envelope;
    expect(envelope).toEqual(buildEnvelope('owner-1', input.payload));
    expect(Object.keys(envelope)).toEqual(['specversion', 'id', 'type', 'source', 'time', 'datacontenttype', 'correlationid', 'data']);
    expect(JSON.stringify(envelope)).toBe(JSON.stringify(buildEnvelope('owner-1', input.payload)));
  });

  it('con un span sin muestrear tampoco se escribe contexto', async () => {
    trace.disable();
    trace.setGlobalTracerProvider(new BasicTracerProvider({ sampler: new AlwaysOffSampler(), spanProcessors: [new SimpleSpanProcessor(exporter)] }));
    const outbox = new MemoryOutbox();
    const server = trace.getTracer('t').startSpan('POST /operations', { kind: SpanKind.SERVER });
    await context.with(trace.setSpan(ROOT_CONTEXT, server), () => new OutboxEventOperations(outbox, {} as EventBus, DEFAULT_EVENT_LIMITS, () => NOW).ingest(input));
    expect(Object.keys(outbox.inserted[0]!.envelope)).not.toContain('traceparent');
    expect(Object.keys(outbox.inserted[0]!.envelope)).not.toContain('tracestate');
  });

  it('el span de lote lleva fp.batch_size y no lleva identificadores', async () => {
    const outbox = new MemoryOutbox();
    const bus: EventBus = { open: async () => ({ publish: async (rows): Promise<PublishReport> => ({ published: rows.map((row) => row.seq), failed: [] }), close: async () => undefined }), ping: async () => true };
    const ops = new OutboxEventOperations(outbox, bus, DEFAULT_EVENT_LIMITS, () => NOW);
    await ops.ingest(input);
    await ops.publishOutbox(new Date(NOW.getTime() + 30_000));
    expect(byName('outbox.reclamar_lote').attributes).toEqual({ 'fp.batch_size': 1 });
    expect(byName('outbox.limpiar').attributes).toEqual({ 'fp.batch_size': 3 });
  });
});

class FakeChannel {
  published: Array<{ exchange: string; key: string; body: Buffer; options: Record<string, unknown> }> = [];
  constructor(private readonly nack = false) {}
  publish(exchange: string, key: string, body: Buffer, options: Record<string, unknown>, confirm: (error: Error | null) => void): boolean {
    this.published.push({ exchange, key, body, options });
    void Promise.resolve().then(() => confirm(this.nack ? new Error('nack') : null));
    return true;
  }
  async close(): Promise<void> { /* sin efecto */ }
}
const session = (channel: FakeChannel): AmqpSession => new AmqpSession({ close: async () => undefined } as never, channel as never, 'flight.events', new Set());
const row = (envelope: OutboxRow['envelope'], seq = 1): OutboxRow => ({ seq, eventId: envelope.id, routingKey: 'booking.confirmed', envelope, attempts: 1 });

describe('Publicación con contexto guardado (T2)', () => {
  it('`publish <eventType>` es PRODUCER hijo del contexto guardado, con enlace a la traza del tick e inyecta traceparent en las cabeceras AMQP', async () => {
    const stored = storedEnvelope();
    const channel = new FakeChannel();
    const tick = trace.getTracer('t').startSpan('scheduler.dispatch-pending');
    const report = await context.with(trace.setSpan(ROOT_CONTEXT, tick), () => session(channel).publish([row(stored.envelope)]));
    tick.end();
    expect(report.published).toEqual([1]);
    const producer = byName('publish booking.confirmed');
    expect(producer.kind).toBe(SpanKind.PRODUCER);
    expect(producer.spanContext().traceId).toBe(stored.traceId);
    expect(parentId(producer)).toBe(stored.serverSpanId);
    expect(producer.links).toHaveLength(1);
    expect(producer.links[0]!.context.traceId).toBe(tick.spanContext().traceId);
    expect(producer.links[0]!.context.spanId).toBe(tick.spanContext().spanId);
    expect(producer.attributes).toEqual({ 'messaging.system': 'rabbitmq', 'messaging.destination.name': 'flight.events', 'messaging.operation.type': 'publish', 'messaging.message.id': ID, 'fp.event_type': 'booking.confirmed' });
    const options = channel.published[0]!.options;
    expect((options.headers as Record<string, unknown>).traceparent).toBe(`00-${producer.spanContext().traceId}-${producer.spanContext().spanId}-01`);
    expect(options).not.toHaveProperty('correlationId'); // decisión del humano: la propiedad AMQP no se fija nunca (ADR-F12d2-01)
    // Con telemetría la única diferencia respecto de `main` son las cabeceras de traza.
    expect(Object.keys(options.headers as object)).toEqual(['x-correlation-id', 'x-intento', 'traceparent']);
    // El cuerpo es el sobre interno guardado, sin tocar.
    expect(JSON.parse(channel.published[0]!.body.toString('utf8'))).toEqual(stored.envelope);
  });

  it('sin contexto guardado no hay span hijo ni cabeceras ni propiedades nuevas: el mensaje es el de main', async () => {
    const channel = new FakeChannel();
    const envelope = buildEnvelope('owner-1', input.payload);
    await session(channel).publish([row(envelope)]);
    expect(exporter.getFinishedSpans()).toHaveLength(0);
    expect(channel.published[0]!.options).toEqual({ persistent: true, mandatory: true, messageId: ID, type: 'booking.confirmed', contentType: 'application/cloudevents+json', headers: { 'x-correlation-id': envelope.correlationid, 'x-intento': 0 } });
  });

  it('con contexto guardado pero telemetría apagada tampoco se agregan cabeceras', async () => {
    const stored = storedEnvelope();
    trace.disable();
    const channel = new FakeChannel();
    await session(channel).publish([row(stored.envelope)]);
    expect(Object.keys(channel.published[0]!.options.headers as object)).toEqual(['x-correlation-id', 'x-intento']);
    expect(channel.published[0]!.options).not.toHaveProperty('correlationId');
  });

  it('un fallo de confirmación marca el span PRODUCER con error', async () => {
    const stored = storedEnvelope();
    const report = await session(new FakeChannel(true)).publish([row(stored.envelope)]);
    expect(report.failed).toEqual([{ seq: 1, code: 'CONFIRM_NACK' }]);
    const producer = byName('publish booking.confirmed');
    expect(producer.status.code).toBe(SpanStatusCode.ERROR);
    expect(producer.attributes['error.type']).toBe('CONFIRM_NACK');
  });
});
