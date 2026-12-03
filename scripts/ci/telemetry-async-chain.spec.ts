/* global beforeAll, beforeEach, afterEach */
import { createHash, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { context, ROOT_CONTEXT, SpanKind, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { DEFAULT_EVENT_LIMITS, OutboxEventOperations } from '../../microservices/esb-service/src/application/event-operations';
import type { EventBus, EventOutbox, NewOutboxEvent, OutboxRow } from '../../microservices/esb-service/src/application/event-ports';
import { AmqpSession } from '../../microservices/esb-service/src/infrastructure/events/amqp-event-bus';
import { WebhookUseCases } from '../../microservices/webhooks-service/src/application/webhook-use-cases';
import type { BusBatch, BusMessage, EventBusConsumer, EventLog, UrlPolicy, WebhookStore } from '../../microservices/webhooks-service/src/application/ports';
import type { Delivery, StoredEvent, Subscription, WebhookPayload } from '../../microservices/webhooks-service/src/domain/webhook';
import { AesGcmCipher } from '../../microservices/webhooks-service/src/infrastructure/security/webhook-security';

// TEL-I2 (variante en memoria, sin broker ni Postgres) y TEL-I3 del camino asíncrono: una compra produce UNA traza
// `create → publish → process → deliver`; los reintentos quedan en la misma traza; `fallidos` lleva error; y el POST al suscriptor sale
// con el mismo cuerpo, la misma firma y las mismas cabeceras (sin traceparent, tracestate, baggage ni x-fp-*) con la telemetría encendida y apagada.
// Los componentes son los reales (ESB: casos de uso y AmqpSession; Webhooks: casos de uso); solo el canal AMQP, la outbox y el almacén son en memoria.
// La variante con RabbitMQ y Postgres reales está en microservices/esb-service/test/e2e/telemetry-bus-end-to-end.spec.ts (RUN_TELEMETRY_E2E=true).
const NOW = new Date('2026-12-03T12:00:00.000Z');
const EVENT_ID = '00000000-0000-4000-8000-0000000000aa';
const OWNER = 'owner-chain';
const FORBIDDEN = /^(traceparent|tracestate|baggage|x-fp-.*)$/i;
const exporter = new InMemorySpanExporter();
beforeAll(() => { context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
beforeEach(() => { trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })); });
afterEach(() => { trace.disable(); });

class MemoryOutbox implements EventOutbox {
  rows: NewOutboxEvent[] = [];
  async insert(event: NewOutboxEvent): Promise<boolean> { this.rows.push(event); return true; }
  async claim(): Promise<OutboxRow[]> { return this.rows.splice(0).map((event, index) => ({ seq: index + 1, eventId: event.eventId, routingKey: event.routingKey, envelope: event.envelope, attempts: 1 })); }
  async markPublished(): Promise<void> { /* sin efecto */ }
  async release(): Promise<void> { /* sin efecto */ }
  async purgePublished(): Promise<number> { return 0; }
  async pendingCount(): Promise<number> { return 0; }
}
interface Sent { key: string; body: Buffer; options: { headers?: Record<string, unknown>; messageId?: string; type?: string; correlationId?: string } }
class FakeChannel { sent: Sent[] = []; publish(_exchange: string, key: string, body: Buffer, options: Sent['options'], confirm: (error: Error | null) => void): boolean { this.sent.push({ key, body, options }); void Promise.resolve().then(() => confirm(null)); return true; } async close(): Promise<void> { /* sin efecto */ } }

class Store implements WebhookStore, EventLog {
  subscriptions: Subscription[] = []; deliveries: Delivery[] = []; events: Array<{ seq: number; eventId: string; traceContext?: string }> = []; failActiveFor = false;
  async createSubscription(input: Subscription) { this.subscriptions.push(input); return input; } async listSubscriptions() { return this.subscriptions; } async deleteSubscription() { return true; }
  async activeFor(ownerId: string, eventType: string) { if (this.failActiveFor) throw new Error('db down'); return this.subscriptions.filter((s) => s.ownerId === ownerId && s.active && s.events.includes(eventType as never)); }
  async getSubscription(id: string) { return this.subscriptions.find((s) => s.id === id) ?? null; }
  async createDeliveries(eventId: string, payload: WebhookPayload, ids: string[], at: Date) { for (const subscriptionId of ids) if (!this.deliveries.some((d) => d.eventId === eventId && d.subscriptionId === subscriptionId)) this.deliveries.push({ id: randomUUID(), eventId, subscriptionId, payload, status: 'PENDING', attempts: 0, nextAttemptAt: at }); }
  async claimPending(at: Date) { return this.deliveries.filter((d) => d.status === 'PENDING' && d.nextAttemptAt <= at).map((d) => ({ ...d })); }
  async delivered(id: string) { this.deliveries.find((d) => d.id === id)!.status = 'DELIVERED'; } async failed() { return undefined; }
  async recordEvent(input: { eventId: string; traceContext?: string }) { const found = this.events.find((e) => e.eventId === input.eventId); if (found) return found.seq; this.events.push({ seq: this.events.length + 1, eventId: input.eventId, ...(input.traceContext ? { traceContext: input.traceContext } : {}) }); return this.events.length; }
  async traceContexts(ids: string[]) { return new Map(this.events.flatMap((e) => (ids.includes(e.eventId) && e.traceContext ? [[e.eventId, e.traceContext] as const] : []))); }
  async listEvents(): Promise<{ items: StoredEvent[]; total: number }> { return { items: [], total: 0 }; }
}
class Message implements BusMessage {
  moved: Array<{ queue: string; attempt: number }> = [];
  constructor(public body: string, public attempt: number, public headers: Record<string, unknown> | undefined, public type: string, public messageId: string) {}
  async ack(): Promise<void> { /* sin efecto */ } async requeue(): Promise<void> { /* sin efecto */ }
  async moveTo(queue: string, attempt: number): Promise<void> { this.moved.push({ queue, attempt }); }
}
const toMessage = (sent: Sent, attempt = 0): Message => new Message(sent.body.toString('utf8'), attempt, sent.options.headers, sent.options.type ?? sent.key, sent.options.messageId ?? '');

const policy: UrlPolicy = { assertSafe: async () => undefined };
const cipher = new AesGcmCipher(Buffer.alloc(32, 7).toString('base64'));
const input = { ownerId: OWNER, payload: { eventId: EVENT_ID, eventType: 'booking.confirmed', occurredAt: NOW.toISOString(), apiVersion: 'v1', correlationId: 'corr-chain', data: { bookingId: 'b-1', pnr: 'ABC123', status: 'CONFIRMED' } } };

/** El camino de una compra, como en producción pero sin red: petición → outbox del ESB → publicación del tick → consumo de Webhooks → entrega. */
async function purchase(options: { telemetry: boolean; v2?: boolean }) {
  trace.disable(); exporter.reset();
  if (options.telemetry) trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
  const outbox = new MemoryOutbox(); const channel = new FakeChannel();
  const bus: EventBus = { open: async () => new AmqpSession({ close: async () => undefined } as never, channel as never, 'flight.events', new Set()), ping: async () => true };
  const esb = new OutboxEventOperations(outbox, bus, DEFAULT_EVENT_LIMITS, () => NOW);
  const request = trace.getTracer('t').startSpan('POST /api/v2/vuelos/bookings', { kind: SpanKind.SERVER });
  await context.with(trace.setSpan(ROOT_CONTEXT, request), () => esb.ingest(input));
  request.end();
  const envelope = outbox.rows[0].envelope;
  const tick = trace.getTracer('t').startSpan('scheduler.dispatch-pending');
  await context.with(trace.setSpan(ROOT_CONTEXT, tick), () => esb.publishOutbox(new Date(NOW.getTime() + 30_000)));
  tick.end();
  const posts: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
  const store = new Store(); const queue = { messages: [] as Message[] };
  const consumer: EventBusConsumer = { open: async (): Promise<BusBatch> => ({ next: async () => queue.messages.shift(), close: async () => undefined }) };
  const useCases = new WebhookUseCases(store, policy, cipher, { post: async (url, body, headers) => { posts.push({ url, body, headers }); return 204; } }, { timeoutMs: 5000, backoffMinutes: [1], production: false, sourceCode: 'gabatair', events: { queue: 'q.webhooks.entrega', maxAttempts: 3, pullBatch: 10, pullMaxBatches: 1, pullBudgetMs: 60_000 } }, () => NOW, store, consumer);
  const system = { ownerId: 'gateway-scheduler', role: 'system', correlationId: 'tick' };
  await useCases.create(system, { ownerId: OWNER, url: 'https://hooks.example.test/a', events: ['booking.confirmed'], secret: 'secreto', ...(options.v2 ? { apiVersion: '2' } : {}) });
  return { channel, envelope, request, store, queue, useCases, system, posts, tick };
}
const byName = (name: string): ReadableSpan[] => exporter.getFinishedSpans().filter((span) => span.name === name);
const only = (name: string): ReadableSpan => { const found = byName(name); if (found.length !== 1) throw new Error(`se esperaba un span ${name} y hay ${found.length}`); return found[0]!; };
const parent = (span: ReadableSpan): string | undefined => span.parentSpanContext?.spanId;
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

describe('TEL-I2 (en memoria): una compra es UNA traza create → publish → process → deliver', () => {
  it('petición → create → publish → process → deliver, todo con el mismo trace_id y cada etapa hija de la anterior', async () => {
    const w = await purchase({ telemetry: true });
    w.queue.messages = [toMessage(w.channel.sent[0]!)];
    const webhooksTick = trace.getTracer('t').startSpan('scheduler.dispatch-pending');
    await context.with(trace.setSpan(ROOT_CONTEXT, webhooksTick), () => w.useCases.dispatch(w.system, {}));
    webhooksTick.end();
    const [create, publish, process, deliver] = [only('create booking.confirmed'), only('publish booking.confirmed'), only('process booking.confirmed'), only('deliver booking.confirmed')];
    expect(new Set([create, publish, process, deliver].map((span) => span.spanContext().traceId))).toEqual(new Set([w.request.spanContext().traceId]));
    expect(parent(create)).toBe(w.request.spanContext().spanId);
    expect(parent(publish)).toBe(create.spanContext().spanId);
    expect(parent(process)).toBe(publish.spanContext().spanId);
    expect(parent(deliver)).toBe(process.spanContext().spanId);
    expect([create.kind, publish.kind, process.kind, deliver.kind]).toEqual([SpanKind.INTERNAL, SpanKind.PRODUCER, SpanKind.CONSUMER, SpanKind.CLIENT]);
    // `publish` enlaza a la traza del tick que lo publicó; `process` y `deliver` enlazan a la de Webhooks (su lote o su tick).
    expect(publish.links.map((link) => link.context.spanId)).toEqual([w.tick.spanContext().spanId]);
    expect(process.links.map((link) => link.context.spanId)).toEqual([only('webhooks.ingresar_lote').spanContext().spanId]);
    expect(deliver.links.map((link) => link.context.spanId)).toEqual([only('webhooks.entregar_lote').spanContext().spanId]);
    // Solo nombres de etapa, sin identificadores.
    for (const span of exporter.getFinishedSpans()) expect(span.name).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}|ABC123|owner-chain|b-1|corr-chain/);
  });

  it('el reintento (.espera.N) conserva las cabeceras: es otro CONSUMER de la misma traza; el paso a fallidos deja error y dead_lettered', async () => {
    const w = await purchase({ telemetry: true });
    const sent = w.channel.sent[0]!;
    w.store.failActiveFor = true;
    const first = toMessage(sent, 0); const last = toMessage(sent, 3); // maxAttempts = 3: el intento 3 ya no se reintenta
    w.queue.messages = [first, toMessage(sent, 1), toMessage(sent, 2), last];
    await w.useCases.ingest(w.system);
    const consumers = byName('process booking.confirmed');
    expect(consumers).toHaveLength(4);
    const publish = only('publish booking.confirmed');
    for (const consumer of consumers) { expect(consumer.spanContext().traceId).toBe(publish.spanContext().traceId); expect(parent(consumer)).toBe(publish.spanContext().spanId); }
    expect(consumers.map((span) => span.attributes['messaging.message.delivery_count'])).toEqual([0, 1, 2, 3]);
    expect(consumers.map((span) => span.attributes['fp.outcome'])).toEqual(['retried', 'retried', 'retried', 'failed']);
    expect(consumers[0]!.status.code).not.toBe(2);
    expect(consumers[3]!.status.code).toBe(2);
    expect(consumers[3]!.events.map((event) => event.name)).toContain('dead_lettered');
    // Una copia reintentada conserva el traceparent del PRODUCER (moveTo copia las cabeceras originales).
    expect(first.moved[0]?.queue).toBe('q.webhooks.entrega.espera.1');
    expect(last.moved[0]?.queue).toBe('q.webhooks.entrega.fallidos');
  });

  it('un evento sin contexto (telemetría apagada al ingresar) se entrega igual, sin span deliver y sin error', async () => {
    const w = await purchase({ telemetry: false });
    expect(Object.keys(w.envelope)).not.toContain('traceparent');
    expect(w.channel.sent[0]!.options.headers).toEqual({ 'x-correlation-id': 'corr-chain', 'x-intento': 0 });
    w.queue.messages = [toMessage(w.channel.sent[0]!)];
    await w.useCases.ingest(w.system); // el evento se ingresa con la telemetría apagada: su columna queda en NULL
    expect(w.store.events).toEqual([{ seq: 1, eventId: EVENT_ID }]);
    trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })); // y la entrega ocurre con la telemetría encendida
    await w.useCases.dispatch(w.system, {});
    expect(w.posts).toHaveLength(1);
    expect(byName('deliver booking.confirmed')).toHaveLength(0);
    expect(exporter.getFinishedSpans().filter((span) => span.status.code === 2)).toHaveLength(0);
  });
});

describe('TEL-I3 (con la entrega instrumentada): el POST al suscriptor es idéntico con la telemetría apagada y encendida', () => {
  it.each([['v1', false], ['v2 (CloudEvent firmado)', true]])('%s: mismo cuerpo, misma firma y mismas cabeceras; ninguna de traza', async (_name, v2) => {
    const post = async (telemetry: boolean) => {
      const w = await purchase({ telemetry, v2 });
      w.queue.messages = [toMessage(w.channel.sent[0]!)];
      await w.useCases.dispatch(w.system, {});
      expect(w.posts).toHaveLength(1);
      return { post: w.posts[0]!, envelope: w.envelope, message: w.channel.sent[0]! };
    };
    const off = await post(false); const on = await post(true);
    expect(on.post.body).toBe(off.post.body);
    expect(on.post.url).toBe(off.post.url);
    expect(Object.keys(on.post.headers)).toEqual(Object.keys(off.post.headers));
    const signature = v2 ? 'x-webhook-signature' : 'x-flight-signature';
    // v1 firma con la marca de tiempo del tick (reloj fijo en la prueba): idéntica.
    expect(on.post.headers[signature]).toBe(off.post.headers[signature]);
    expect(Object.keys(on.post.headers).filter((name) => FORBIDDEN.test(name))).toEqual([]);
    expect(on.post.body).not.toMatch(/traceparent|tracestate|baggage|x-fp-/i);
    expect(digest(on.post)).toBe(digest(off.post));
    // Lo que sí cambia, y solo dentro del bus: el sobre interno y las cabeceras AMQP.
    expect(Object.keys(off.envelope)).not.toContain('traceparent');
    expect(Object.keys(on.envelope)).toContain('traceparent');
    expect(Object.keys(off.message.options.headers!)).toEqual(['x-correlation-id', 'x-intento']);
    expect(Object.keys(on.message.options.headers!)).toEqual(['x-correlation-id', 'x-intento', 'traceparent']);
  });
});
