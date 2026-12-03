import { randomUUID } from 'node:crypto'; import { Buffer } from 'node:buffer';
import { context, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { currentTraceCarrier } from '@flight-platform/shared';
import { BusBatch, BusMessage, EventBusConsumer, EventLog, UrlPolicy, WebhookStore } from '../../src/application/ports';
import { WebhookUseCases } from '../../src/application/webhook-use-cases';
import { Delivery, StoredEvent, Subscription, WebhookPayload } from '../../src/domain/webhook';
import { AesGcmCipher } from '../../src/infrastructure/security/webhook-security';

// F12d2 T3, T4 y T5 con exportador en memoria: CONSUMER hijo del PRODUCER, reintentos en la misma traza, `fallidos` con error,
// `deliver` colgado del contexto guardado y entrega sin span cuando el evento no tiene contexto.
/* global beforeEach, beforeAll, afterEach */
const now = new Date('2026-12-03T12:00:00.000Z'); const ctx = { ownerId: 'gateway-scheduler', role: 'system', correlationId: 'test' };
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

class Store implements WebhookStore, EventLog {
  subscriptions: Subscription[] = []; deliveries: Delivery[] = []; events: Array<{ seq: number; eventId: string; traceContext?: string }> = [];
  async createSubscription(input: Subscription) { this.subscriptions.push(input); return input; } async listSubscriptions() { return this.subscriptions; } async deleteSubscription() { return true; }
  failActiveFor = false;
  async activeFor(ownerId: string, eventType: string) { if (this.failActiveFor) throw new Error('db down'); return this.subscriptions.filter((s) => s.ownerId === ownerId && s.active && s.events.includes(eventType as never)); }
  async getSubscription(id: string) { return this.subscriptions.find((s) => s.id === id) ?? null; }
  async createDeliveries(eventId: string, payload: WebhookPayload, ids: string[], at: Date) { for (const subscriptionId of ids) if (!this.deliveries.some((d) => d.eventId === eventId && d.subscriptionId === subscriptionId)) this.deliveries.push({ id: randomUUID(), eventId, subscriptionId, payload, status: 'PENDING', attempts: 0, nextAttemptAt: at }); }
  async claimPending(at: Date) { return this.deliveries.filter((d) => d.status === 'PENDING' && d.nextAttemptAt <= at).map((d) => ({ ...d })); }
  async delivered(id: string) { this.deliveries.find((d) => d.id === id)!.status = 'DELIVERED'; } async failed() { return undefined; }
  async recordEvent(input: { eventId: string; traceContext?: string }) { const found = this.events.find((e) => e.eventId === input.eventId); if (found) return found.seq; this.events.push({ seq: this.events.length + 1, eventId: input.eventId, ...(input.traceContext ? { traceContext: input.traceContext } : {}) }); return this.events.length; }
  async traceContexts(eventIds: string[]) { return new Map(this.events.flatMap((e) => (eventIds.includes(e.eventId) && e.traceContext ? [[e.eventId, e.traceContext] as const] : []))); }
  async listEvents(): Promise<{ items: StoredEvent[]; total: number }> { return { items: [], total: 0 }; }
}
class FakeMessage implements BusMessage {
  acked = 0; moved: Array<{ queue: string; attempt: number; reason?: string }> = [];
  constructor(public body: string, public attempt = 0, public headers?: Record<string, unknown>, public type = 'booking.confirmed', public messageId = ID(1)) {}
  async ack() { this.acked += 1; } async requeue() { return undefined; }
  async moveTo(queue: string, attempt: number, reason?: string) { this.moved.push({ queue, attempt, reason }); }
}
class FakeBus implements EventBusConsumer { constructor(public messages: FakeMessage[] = []) {} async open(): Promise<BusBatch> { return { next: async () => this.messages.shift(), close: async () => undefined }; } }
const cloudEvent = (n: number) => JSON.stringify({ specversion: '1.0', id: ID(n), type: 'ec.edu.epn.booking.vuelos.booking.confirmed', source: '/gabatair/esb', time: now.toISOString(), datacontenttype: 'application/json', correlationid: ID(n), data: { ownerId: 'owner-a', payload: { eventId: ID(n), eventType: 'booking.confirmed', occurredAt: now.toISOString(), apiVersion: 'v1', data: { bookingId: 'b', pnr: 'ABC123', status: 'CONFIRMED' } } } });
const policy: UrlPolicy = { assertSafe: jest.fn().mockResolvedValue(undefined) }; const cipher = new AesGcmCipher(Buffer.alloc(32, 7).toString('base64'));
const settings = { queue: 'q.webhooks.entrega', maxAttempts: 3, pullBatch: 2, pullMaxBatches: 3, pullBudgetMs: 60_000 };

const exporter = new InMemorySpanExporter();
beforeAll(() => { context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
beforeEach(() => { trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })); });
afterEach(() => { trace.disable(); });
const spans = (name: string): ReadableSpan[] => exporter.getFinishedSpans().filter((span) => span.name === name);
const only = (name: string): ReadableSpan => { const found = spans(name); if (found.length !== 1) throw new Error(`se esperaba un span ${name} y hay ${found.length}`); return found[0]!; };
const parentOf = (span: ReadableSpan): string | undefined => span.parentSpanContext?.spanId;

/** El `traceparent` que dejó el PRODUCER del ESB en las cabeceras del mensaje. */
function producerHeaders(): { headers: Record<string, unknown>; traceId: string; spanId: string } {
  const producer = trace.getTracer('esb').startSpan('publish booking.confirmed', { kind: SpanKind.PRODUCER });
  const carrier = context.with(trace.setSpan(ROOT_CONTEXT, producer), () => currentTraceCarrier());
  producer.end(); exporter.reset();
  return { headers: { 'x-correlation-id': 'c', 'x-intento': 0, traceparent: carrier!.traceparent }, traceId: producer.spanContext().traceId, spanId: producer.spanContext().spanId };
}

describe('F12d2 T3: consumo con traza (basic.get)', () => {
  let store: Store; let bus: FakeBus; let useCases: WebhookUseCases;
  beforeEach(async () => {
    store = new Store(); bus = new FakeBus();
    useCases = new WebhookUseCases(store, policy, cipher, { post: jest.fn().mockResolvedValue(204) }, { timeoutMs: 5000, backoffMinutes: [1], production: false, events: settings }, () => now, store, bus);
    await useCases.create(ctx, { ownerId: 'owner-a', url: 'https://hooks.example.test/1', events: ['booking.confirmed'], secret: 'secret' });
  });

  it('`process <eventType>` es CONSUMER hijo del PRODUCER, con delivery_count, y guarda su contexto en el evento (T4/T5)', async () => {
    const producer = producerHeaders();
    bus.messages = [new FakeMessage(cloudEvent(1), 0, producer.headers)];
    await useCases.ingest(ctx);
    const consumer = only('process booking.confirmed');
    expect(consumer.kind).toBe(SpanKind.CONSUMER);
    expect(consumer.spanContext().traceId).toBe(producer.traceId);
    expect(parentOf(consumer)).toBe(producer.spanId);
    expect(consumer.attributes).toMatchObject({ 'messaging.system': 'rabbitmq', 'messaging.destination.name': 'q.webhooks.entrega', 'messaging.operation.type': 'process', 'messaging.message.delivery_count': 0, 'messaging.message.id': ID(1), 'fp.event_type': 'booking.confirmed', 'fp.outcome': 'ingested' });
    expect(consumer.status.code).not.toBe(SpanStatusCode.ERROR);
    // El contexto guardado en el evento es el del CONSUMER.
    expect(store.events[0]?.traceContext).toBe(`00-${consumer.spanContext().traceId}-${consumer.spanContext().spanId}-01`);
    const batch = only('webhooks.ingresar_lote'); expect(batch.attributes).toEqual({ 'fp.batch_size': 1 });
  });

  it('un reintento conserva las cabeceras: es otro CONSUMER de la misma traza', async () => {
    const producer = producerHeaders();
    // Un fallo transitorio (la base no responde) es reintentable: va a la siguiente espera.
    const first = new FakeMessage(cloudEvent(1), 0, producer.headers); const retry = new FakeMessage(cloudEvent(1), 1, producer.headers);
    store.failActiveFor = true;
    bus.messages = [first, retry];
    await useCases.ingest(ctx);
    const consumers = spans('process booking.confirmed');
    expect(consumers).toHaveLength(2);
    for (const span of consumers) { expect(span.spanContext().traceId).toBe(producer.traceId); expect(parentOf(span)).toBe(producer.spanId); expect(span.attributes['fp.outcome']).toBe('retried'); expect(span.status.code).not.toBe(SpanStatusCode.ERROR); }
    expect(consumers.map((span) => span.attributes['messaging.message.delivery_count'])).toEqual([0, 1]);
    expect(first.moved[0]?.queue).toBe('q.webhooks.entrega.espera.1');
    expect(retry.moved[0]?.queue).toBe('q.webhooks.entrega.espera.2');
  });

  it('el paso a `fallidos` marca el span con error y agrega el evento dead_lettered', async () => {
    const producer = producerHeaders();
    bus.messages = [new FakeMessage('no-json', 2, producer.headers)];
    await useCases.ingest(ctx);
    const consumer = only('process booking.confirmed');
    expect(consumer.status.code).toBe(SpanStatusCode.ERROR);
    expect(consumer.attributes['error.type']).toBe('INVALID_ENVELOPE');
    expect(consumer.attributes['fp.outcome']).toBe('failed');
    expect(consumer.events.map((event) => event.name)).toContain('dead_lettered');
  });

  it('un tipo de evento raro no entra al nombre del span', async () => {
    bus.messages = [new FakeMessage(cloudEvent(1), 0, undefined, 'Booking Confirmed 123')];
    await useCases.ingest(ctx);
    expect(spans('process unknown')).toHaveLength(1);
  });

  it('sin telemetría el ingreso se comporta igual y no guarda contexto', async () => {
    const stale = producerHeaders().headers;
    trace.disable();
    bus.messages = [new FakeMessage(cloudEvent(1), 0, stale)];
    expect(await useCases.ingest(ctx)).toEqual({ ingested: 1, retried: 0, failed: 0 });
    expect(store.events[0]).toEqual({ seq: 1, eventId: ID(1) });
  });
});

describe('F12d2 T4: entrega en la misma traza (D-7)', () => {
  let store: Store; let useCases: WebhookUseCases; let post: jest.Mock;
  const publishEvent = (n: number) => useCases.publish(ctx, { ownerId: 'owner-a', payload: { eventId: ID(n), eventType: 'booking.confirmed', occurredAt: now.toISOString(), apiVersion: 'v1', data: { bookingId: 'b', pnr: 'ABC123', status: 'CONFIRMED' } } });
  beforeEach(async () => {
    store = new Store(); post = jest.fn().mockResolvedValue(204);
    useCases = new WebhookUseCases(store, policy, cipher, { post }, { timeoutMs: 5000, backoffMinutes: [1], production: false }, () => now, store);
    await useCases.create(ctx, { ownerId: 'owner-a', url: 'https://hooks.example.test/1', events: ['booking.confirmed'], secret: 'secret' });
  });

  it('T5: el ingreso directo por gRPC guarda el contexto del span activo y `deliver` cuelga de él, con enlace al tick', async () => {
    const server = trace.getTracer('t').startSpan('webhooks.WebhooksService/PublishEvent', { kind: SpanKind.SERVER });
    await context.with(trace.setSpan(ROOT_CONTEXT, server), () => publishEvent(1));
    server.end();
    expect(store.events[0]?.traceContext).toBe(`00-${server.spanContext().traceId}-${server.spanContext().spanId}-01`);
    const tick = trace.getTracer('t').startSpan('scheduler.dispatch-pending');
    await context.with(trace.setSpan(ROOT_CONTEXT, tick), () => useCases.dispatch(ctx, {}));
    tick.end();
    const deliver = only('deliver booking.confirmed');
    expect(deliver.kind).toBe(SpanKind.CLIENT);
    expect(deliver.spanContext().traceId).toBe(server.spanContext().traceId);
    expect(parentOf(deliver)).toBe(server.spanContext().spanId);
    expect(deliver.links.map((link) => link.context.spanId)).toContain(only('webhooks.entregar_lote').spanContext().spanId);
    expect(deliver.attributes).toEqual({ 'fp.event_type': 'booking.confirmed', 'http.response.status_code': 204, 'fp.outcome': 'delivered' });
    expect(only('webhooks.entregar_lote').attributes).toEqual({ 'fp.batch_size': 1 });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('un evento sin contexto (columna NULL) se entrega igual, sin span `deliver` y sin error', async () => {
    trace.disable(); await publishEvent(1);
    expect(store.events[0]).toEqual({ seq: 1, eventId: ID(1) });
    trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
    await expect(useCases.dispatch(ctx, {})).resolves.toBe(1);
    expect(spans('deliver booking.confirmed')).toHaveLength(0);
    expect(exporter.getFinishedSpans().filter((span) => span.status.code === SpanStatusCode.ERROR)).toHaveLength(0);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('una entrega rechazada deja el span con error y el resultado del reintento', async () => {
    const server = trace.getTracer('t').startSpan('webhooks.WebhooksService/PublishEvent', { kind: SpanKind.SERVER });
    await context.with(trace.setSpan(ROOT_CONTEXT, server), () => publishEvent(1));
    post.mockResolvedValue(500);
    await useCases.dispatch(ctx, {});
    const deliver = only('deliver booking.confirmed');
    expect(deliver.status.code).toBe(SpanStatusCode.ERROR);
    expect(deliver.attributes).toMatchObject({ 'http.response.status_code': 500, 'fp.outcome': 'retry', 'error.type': 'DELIVERY_FAILED' });
  });

  it('el POST sigue idéntico: mismo cuerpo y cabeceras con y sin telemetría', async () => {
    const server = trace.getTracer('t').startSpan('webhooks.WebhooksService/PublishEvent', { kind: SpanKind.SERVER });
    await context.with(trace.setSpan(ROOT_CONTEXT, server), () => publishEvent(1));
    await useCases.dispatch(ctx, {});
    const withTelemetry = post.mock.calls[0]!; post.mockClear();
    trace.disable(); store.deliveries.forEach((d) => { d.status = 'PENDING'; });
    await useCases.dispatch(ctx, {});
    const without = post.mock.calls[0]!;
    expect(without[1]).toBe(withTelemetry[1]);
    expect(Object.keys(without[2] as object)).toEqual(Object.keys(withTelemetry[2] as object));
    expect(JSON.stringify(withTelemetry)).not.toMatch(/traceparent|tracestate|baggage|x-fp-/i);
  });
});
