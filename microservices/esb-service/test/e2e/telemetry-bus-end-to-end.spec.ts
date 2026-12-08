/* global __dirname, afterAll, beforeAll, beforeEach */
// TEL-I2 y TEL-I3 con RabbitMQ y Postgres REALES (F12d2 T9): outbox del ESB → broker → Webhooks → entrega, con exportador en memoria.
// Una compra produce UNA traza `create → publish → process → deliver`; el reintento (.espera.N) conserva las cabeceras y queda en la misma traza;
// el paso a `fallidos` marca el span con error y agrega `dead_lettered`; el POST al suscriptor sale sin cabeceras de traza.
//
// SUITE OPCIONAL: solo con RUN_TELEMETRY_E2E=true. Carga el .env del ESB y el de Webhooks con dotenv.parse (sin tocar process.env ni imprimir valores),
// igual que bus-end-to-end.spec.ts: por la regla de AGENTS.md la ejecuta el humano o el auditor, con el broker y Postgres locales en marcha y la
// migración 20261203000000_events_trace_context aplicada en `webhooks`.
//   $env:RUN_TELEMETRY_E2E='true'; npx jest microservices/esb-service/test/e2e/telemetry-bus-end-to-end.spec.ts --runInBand; Remove-Item Env:RUN_TELEMETRY_E2E
import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { context, ROOT_CONTEXT, SpanKind, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import amqp from 'amqplib';
import { parse } from 'dotenv';
import { WebhookUseCases } from '../../../webhooks-service/src/application/webhook-use-cases';
import { PrismaClient as WebhooksPrisma } from '../../../webhooks-service/src/infrastructure/persistence/prisma-client/client';
import { PrismaWebhookStore } from '../../../webhooks-service/src/infrastructure/persistence/prisma-webhook-store';
import { AmqpEventBusConsumer } from '../../../webhooks-service/src/infrastructure/events/amqp-event-bus-consumer';
import { AesGcmCipher } from '../../../webhooks-service/src/infrastructure/security/webhook-security';
import { DEFAULT_EVENT_LIMITS, OutboxEventOperations } from '../../src/application/event-operations';
import { DEFAULT_RETRY_TTLS_MS, topologyFor, WEBHOOKS_BINDINGS, WEBHOOKS_QUEUE, waitQueueName } from '../../src/domain/events';
import { AmqpEventBus } from '../../src/infrastructure/events/amqp-event-bus';
import { PrismaEventOutbox } from '../../src/infrastructure/persistence/prisma-event-outbox';
import { PrismaClient as EsbPrisma } from '../../src/infrastructure/persistence/prisma-client/client';

const describeE2e = process.env.RUN_TELEMETRY_E2E === 'true' ? describe : describe.skip;
const read = (file: string): Record<string, string> => (existsSync(file) ? parse(readFileSync(file)) : {});
const run = `e2etel${randomUUID().slice(0, 8)}`;
const system = { role: 'system', ownerId: 'gateway-scheduler', correlationId: 'tel-e2e' };
const FORBIDDEN = /^(traceparent|tracestate|baggage|x-fp-.*)$/i;
const exporter = new InMemorySpanExporter();

describeE2e('TEL-I2 / TEL-I3 (RabbitMQ y Postgres reales): create → publish → process → deliver en una sola traza', () => {
  let esbPrisma: EsbPrisma; let whPrisma: WebhooksPrisma; let ops: OutboxEventOperations; let rabbit = ''; let failIngest = false;
  let useCases: WebhookUseCases; const posts: Array<{ body: string; headers: Record<string, string> }> = [];

  beforeAll(async () => {
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    const esbEnv = read(join(__dirname, '..', '..', '.env')); const whEnv = read(join(__dirname, '..', '..', '..', 'webhooks-service', '.env'));
    for (const [name, value] of [['esb DATABASE_URL', esbEnv.DATABASE_URL], ['esb RABBITMQ_URL', esbEnv.RABBITMQ_URL], ['webhooks DATABASE_URL', whEnv.DATABASE_URL], ['webhooks RABBITMQ_URL', whEnv.RABBITMQ_URL]]) if (!value) throw new Error(`${name} is required for the telemetry bus end-to-end test`);
    rabbit = whEnv.RABBITMQ_URL;
    esbPrisma = new EsbPrisma({ datasources: { db: { url: esbEnv.DATABASE_URL } } }); await esbPrisma.$connect();
    whPrisma = new WebhooksPrisma({ datasources: { db: { url: whEnv.DATABASE_URL } } }); await whPrisma.$connect();
    ops = new OutboxEventOperations(new PrismaEventOutbox(esbPrisma), new AmqpEventBus(esbEnv.RABBITMQ_URL, topologyFor(WEBHOOKS_QUEUE, WEBHOOKS_BINDINGS, DEFAULT_RETRY_TTLS_MS), 3000), DEFAULT_EVENT_LIMITS);
    const real = new PrismaWebhookStore(whPrisma);
    // Un fallo de ingreso inyectable (la base «no responde») para provocar el reintento y el paso a fallidos sin esperar los TTL de las colas de espera.
    const store = new Proxy(real, { get: (target, property, receiver) => (property === 'activeFor' ? async (...args: Parameters<PrismaWebhookStore['activeFor']>) => { if (failIngest) throw new Error('db down'); return target.activeFor(...args); } : Reflect.get(target, property, receiver)) });
    useCases = new WebhookUseCases(store, { assertSafe: async () => undefined }, new AesGcmCipher(Buffer.alloc(32, 3).toString('base64')), { post: async (_url, body, headers) => { posts.push({ body, headers }); return 204; } },
      { timeoutMs: 5000, backoffMinutes: [1], production: false, sourceCode: 'gabatair', events: { queue: WEBHOOKS_QUEUE, maxAttempts: 3, pullBatch: 100, pullMaxBatches: 5, pullBudgetMs: 30_000 } }, () => new Date(), store as unknown as PrismaWebhookStore, new AmqpEventBusConsumer(whEnv.RABBITMQ_URL, WEBHOOKS_QUEUE, 3000));
  }, 90_000);
  beforeEach(() => { trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })); failIngest = false; });
  afterAll(async () => {
    trace.disable();
    try {
      await esbPrisma?.outboxEvent.deleteMany({ where: { ownerId: { startsWith: run } } });
      await whPrisma?.event.deleteMany({ where: { ownerId: { startsWith: run } } }); await whPrisma?.subscription.deleteMany({ where: { ownerId: { startsWith: run } } });
    } finally { await esbPrisma?.$disconnect(); await whPrisma?.$disconnect(); }
  }, 60_000);

  const byName = (name: string): ReadableSpan[] => exporter.getFinishedSpans().filter((span) => span.name === name);
  const one = (name: string): ReadableSpan => { const found = byName(name); if (found.length !== 1) throw new Error(`se esperaba un span ${name} y hay ${found.length}`); return found[0]!; };
  const parent = (span: ReadableSpan): string | undefined => span.parentSpanContext?.spanId;
  const emit = async (owner: string) => {
    const request = trace.getTracer('e2e').startSpan('POST /internal/v1/operations/:operation', { kind: SpanKind.SERVER });
    await context.with(trace.setSpan(ROOT_CONTEXT, request), () => ops.ingest({ ownerId: owner, payload: { eventId: randomUUID(), eventType: 'booking.checked_in', occurredAt: new Date().toISOString(), apiVersion: '1.5.0.0', correlationId: `${run}-corr`, data: { bookingId: randomUUID(), pnr: 'E2E123' } } }));
    request.end();
    const tick = trace.getTracer('e2e').startSpan('scheduler.dispatch-pending');
    const published = await context.with(trace.setSpan(ROOT_CONTEXT, tick), () => ops.publishOutbox(new Date(Date.now() + 30_000)));
    tick.end();
    expect(published).toMatchObject({ brokerAvailable: true });
    return request;
  };
  /** Lee un mensaje de una cola con basic.get (con el original sin confirmar devuelto al cerrar) y lo devuelve ya confirmado. */
  const take = async (queue: string): Promise<{ content: Buffer; headers: Record<string, unknown> } | undefined> => {
    const connection = await amqp.connect(rabbit); const channel = await connection.createChannel();
    try { const message = await channel.get(queue, { noAck: true }); return message ? { content: message.content, headers: message.properties.headers ?? {} } : undefined; } finally { await channel.close(); await connection.close(); }
  };

  it('TEL-I2: una compra es una sola traza create → publish → process → deliver, y el CloudEvent de cliente no lleva contexto de traza (TEL-I3)', async () => {
    const owner = `${run}-a`;
    await useCases.create(system, { ownerId: owner, url: 'https://hooks.example.test/tel-v2', events: ['booking.checked_in'], secret: 'tel-secret', apiVersion: '2' });
    posts.length = 0;
    const request = await emit(owner);
    await useCases.dispatch(system, {});
    const [create, publish, process_, deliver] = [one('create booking.checked_in'), one('publish booking.checked_in'), one('process booking.checked_in'), one('deliver booking.checked_in')];
    for (const span of [create, publish, process_, deliver]) expect(span.spanContext().traceId).toBe(request.spanContext().traceId);
    expect([parent(create), parent(publish), parent(process_), parent(deliver)]).toEqual([request.spanContext().spanId, create.spanContext().spanId, publish.spanContext().spanId, process_.spanContext().spanId]);
    expect([publish.kind, process_.kind, deliver.kind]).toEqual([SpanKind.PRODUCER, SpanKind.CONSUMER, SpanKind.CLIENT]);
    // La columna nueva guarda el contexto del CONSUMER.
    const stored = await whPrisma.event.findFirst({ where: { ownerId: owner } });
    expect(stored?.traceContext).toBe(`00-${process_.spanContext().traceId}-${process_.spanContext().spanId}-01`);
    // TEL-I3: el POST al suscriptor no lleva cabeceras ni campos de traza; el cuerpo es el CloudEvent v2 de siempre.
    expect(posts).toHaveLength(1);
    expect(Object.keys(posts[0]!.headers).filter((name) => FORBIDDEN.test(name))).toEqual([]);
    expect(posts[0]!.body).not.toMatch(/traceparent|tracestate|baggage|x-fp-/i);
    expect(Object.keys(JSON.parse(posts[0]!.body) as object)).not.toContain('traceparent');
  }, 60_000);

  it('TEL-I2: el reintento conserva las cabeceras del broker (misma traza) y fallidos deja el span con error y dead_lettered', async () => {
    const owner = `${run}-b`;
    await useCases.create(system, { ownerId: owner, url: 'https://hooks.example.test/tel-retry', events: ['booking.checked_in'], secret: 'tel-secret' });
    const request = await emit(owner);
    // Intento 0: la base «no responde» → el mensaje va a .espera.1 con sus cabeceras originales.
    failIngest = true; await useCases.ingest(system);
    const waiting = await take(waitQueueName(WEBHOOKS_QUEUE, 1));
    expect(waiting).toBeDefined();
    const publish = one('publish booking.checked_in');
    expect(String(waiting!.headers.traceparent)).toBe(`00-${publish.spanContext().traceId}-${publish.spanContext().spanId}-01`);
    expect(waiting!.headers['x-intento']).toBe(1);
    // El TTL de la cola de espera devuelve el mensaje a la principal: se emula con un envío directo (misma cabecera) y se agota maxAttempts.
    const connection = await amqp.connect(rabbit); const channel = await connection.createConfirmChannel();
    try { channel.sendToQueue(WEBHOOKS_QUEUE, waiting!.content, { persistent: true, contentType: 'application/cloudevents+json', type: 'booking.checked_in', headers: { ...waiting!.headers, 'x-intento': 3 } }); await channel.waitForConfirms(); } finally { await channel.close(); await connection.close(); }
    await useCases.ingest(system);
    const consumers = byName('process booking.checked_in');
    expect(consumers).toHaveLength(2);
    for (const consumer of consumers) { expect(consumer.spanContext().traceId).toBe(request.spanContext().traceId); expect(parent(consumer)).toBe(publish.spanContext().spanId); }
    expect(consumers.map((span) => span.attributes['messaging.message.delivery_count'])).toEqual([0, 3]);
    const failed = consumers[1]!;
    expect(failed.status.code).toBe(2);
    expect(failed.attributes['fp.outcome']).toBe('failed');
    expect(failed.events.map((event) => event.name)).toContain('dead_lettered');
    const dead = await take(`${WEBHOOKS_QUEUE}.fallidos`);
    expect(String(dead?.headers.traceparent)).toContain(publish.spanContext().traceId); // limpia el mensaje de fallidos y confirma que conservó el contexto
  }, 60_000);
});
