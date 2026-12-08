import { createHmac, randomUUID } from 'node:crypto';
import { carrierFromHeaders, contextFromCarrier, currentTraceCarrier, DomainError, markSpanError, RequestContext, requireRole, withSpan, type TraceSpan } from '@flight-platform/shared';
import { z } from 'zod';
import { BusMessage, EventBusConsumer, EventLog, SecretCipher, HttpPoster, UrlPolicy, WebhookStore } from './ports';
import { retryDecision } from '../domain/event-retry';
import { createSubscription, deleteSubscription, dispatchPending, listEvents, listSubscriptions, publishEvent } from './schemas';
import { buildCloudEvent, Delivery, maskSecret, retryAt, Subscription, v1Body, WebhookPayload } from '../domain/webhook';

/** Solo estas formas llegan al nombre del span y a sus atributos: nunca texto libre del mensaje. */
const EVENT_TYPE = /^[a-z_]+\.[a-z_]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validated<T extends z.ZodObject>(schema: T, input: unknown): z.output<T> {
  const result = schema.strict().safeParse(input);
  if (!result.success) throw new DomainError('VALIDATION_FAILED');
  return result.data as z.output<T>;
}

/** Campos extra del evento v2: un objeto JSON plano; cualquier otra forma se rechaza. */
function parseExtra(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new DomainError('VALIDATION_FAILED'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new DomainError('VALIDATION_FAILED');
  return parsed as Record<string, unknown>;
}

const subscriptionView = (s: Subscription, secret: string) => ({ id: s.id, url: s.url, events: s.events, secret: maskSecret(secret), ...(s.apiVersion === '2' ? { active: s.active, ...(s.createdAt ? { createdAt: s.createdAt.toISOString() } : {}) } : {}) });

export interface EventIngestConfig { queue: string; maxAttempts: number; pullBatch: number; pullMaxBatches: number; pullBudgetMs: number; log?: (entry: object, message: string) => void }

export class WebhookUseCases {
  constructor(private readonly store: WebhookStore, private readonly policy: UrlPolicy, private readonly cipher: SecretCipher, private readonly poster: HttpPoster, private readonly config: { timeoutMs: number; backoffMinutes: number[]; production: boolean; sourceCode?: string; /** Reintentos de las suscripciones v2 (el contrato fija 1, 5, 30, 120 y 360 min). */ backoffMinutesV2?: number[]; /** Consumo del bus de eventos (F12b-2); sin `bus` no se retira nada. */ events?: EventIngestConfig }, private readonly now = () => new Date(), private readonly eventLog?: EventLog, private readonly bus?: EventBusConsumer) {}
  async create(_ctx: RequestContext, input: unknown) { const r = validated(createSubscription, input); await this.policy.assertSafe(r.url); const secret = r.secret ?? randomUUID().replaceAll('-', ''); const row = await this.store.createSubscription({ id: randomUUID(), ownerId: r.ownerId, url: r.url, events: r.events, encryptedSecret: this.cipher.encrypt(secret), active: true, ...(r.apiVersion === '2' ? { apiVersion: '2' } : {}) }); return subscriptionView({ ...row, apiVersion: r.apiVersion }, secret); }
  async list(_ctx: RequestContext, input: unknown) { const r = validated(listSubscriptions, input); return (await this.store.listSubscriptions(r.ownerId)).map((s) => subscriptionView(s, this.cipher.decrypt(s.encryptedSecret))); }
  async delete(_ctx: RequestContext, input: unknown) { const r = validated(deleteSubscription, input); if (!(await this.store.deleteSubscription(r.id, r.ownerId))) throw new DomainError('NOT_FOUND'); }
  async publish(_ctx: RequestContext, input: unknown) {
    const r = validated(publishEvent, input);
    const { dataJson, ...core } = r.payload.data ?? {}; const extra = dataJson ? parseExtra(dataJson) : undefined;
    const payload: WebhookPayload = { eventId: r.payload.eventId ?? randomUUID(), eventType: r.payload.eventType, occurredAt: new Date(r.payload.occurredAt ?? this.now()).toISOString(), apiVersion: r.payload.apiVersion ?? '1.5.0.0', ...(r.payload.data ? { data: core } : {}) };
    if (this.eventLog) {
      // Contexto de la traza que ingresa el evento (F12d2): el CONSUMER del bus, o el SERVER gRPC del camino directo (T5). Sin span muestreado es `undefined`.
      const traceContext = currentTraceCarrier()?.traceparent;
      payload.seq = await this.eventLog.recordEvent({ eventId: payload.eventId, ownerId: r.ownerId, eventType: payload.eventType, occurredAt: new Date(payload.occurredAt), apiVersion: payload.apiVersion, correlationId: r.payload.correlationId, data: { ...(extra ?? {}), ...core }, ...(traceContext ? { traceContext } : {}) });
      payload.ownerId = r.ownerId; if (r.payload.correlationId) payload.correlationId = r.payload.correlationId; if (extra) payload.extra = extra;
    }
    const subscriptions = await this.store.activeFor(r.ownerId, payload.eventType); await this.store.createDeliveries(payload.eventId, payload, subscriptions.map((s) => s.id), this.now()); return { eventId: payload.eventId };
  }
  async listEvents(_ctx: RequestContext, input: unknown) {
    const r = validated(listEvents, input); if (!this.eventLog) throw new DomainError('VALIDATION_FAILED');
    const { items, total } = await this.eventLog.listEvents({ ownerPrefix: r.ownerPrefix, afterSeq: r.afterSeq, limit: r.limit ?? 50, eventType: r.eventType });
    return { items: items.map((e) => ({ seq: e.seq, eventId: e.eventId, ownerId: e.ownerId, eventType: e.eventType, occurredAt: e.occurredAt, apiVersion: e.apiVersion, ...(e.correlationId ? { correlationId: e.correlationId } : {}), dataJson: JSON.stringify(e.data) })), total };
  }
  /**
   * Retira por lotes los eventos del bus (ADR-F12b-04/05) y los ingresa con el mismo caso de uso que `PublishEvent`: el feed y las entregas salen
   * idénticos. Es idempotente por `eventId` (`events.event_id` y `deliveries (event_id, subscription_id)` únicos). Nunca lanza: un broker caído
   * solo se registra y las entregas ya pendientes siguen su curso.
   */
  async ingest(ctx: RequestContext): Promise<{ ingested: number; retried: number; failed: number }> {
    const result = { ingested: 0, retried: 0, failed: 0 };
    const settings = this.config.events;
    if (!this.bus || !settings) return result;
    const log = settings.log ?? (() => undefined);
    let batch; try { batch = await this.bus.open(); } catch { log({ dependency: 'event-bus', code: 'BUS_UNAVAILABLE' }, 'event ingestion skipped'); return result; }
    const limit = settings.pullBatch * settings.pullMaxBatches; const started = Date.now(); const open = batch;
    // Span de lote `webhooks.ingresar_lote` (F12d2 T3): cada mensaje abre su CONSUMER, hijo del PRODUCER que viaja en sus cabeceras.
    await withSpan('webhooks.ingresar_lote', {}, async (batchSpan) => {
      let fetched = 0;
      try {
        for (let taken = 0; taken < limit && Date.now() - started < settings.pullBudgetMs; taken += 1) {
          const message = await open.next();
          if (!message) break;
          fetched += 1;
          const outcome = await this.consume(ctx, message, settings);
          result[outcome] += 1;
        }
      } catch { log({ dependency: 'event-bus', code: 'BUS_ERROR' }, 'event ingestion interrupted'); } finally { await open.close().catch(() => undefined); }
      batchSpan.setAttribute('fp.batch_size', fetched);
    });
    if (result.ingested || result.retried || result.failed) log({ ...result }, 'events ingested from bus');
    return result;
  }
  /** `process <eventType>` (CONSUMER): hijo del PRODUCER guardado en las cabeceras AMQP; cada reintento (`.espera.N`) es otro CONSUMER de la misma traza. */
  private consume(ctx: RequestContext, message: BusMessage, settings: EventIngestConfig): Promise<'ingested' | 'retried' | 'failed'> {
    const eventType = message.type && EVENT_TYPE.test(message.type) ? message.type : undefined;
    return withSpan(`process ${eventType ?? 'unknown'}`, {
      kind: 'consumer', parent: carrierFromHeaders(message.headers), linkToActive: true,
      attributes: { 'messaging.system': 'rabbitmq', 'messaging.destination.name': settings.queue, 'messaging.operation.type': 'process', 'messaging.message.delivery_count': message.attempt, ...(message.messageId && UUID.test(message.messageId) ? { 'messaging.message.id': message.messageId } : {}), ...(eventType ? { 'fp.event_type': eventType } : {}) }
    }, async (span) => {
      const outcome = await this.handleMessage(ctx, message, settings, span);
      span.setAttribute('fp.outcome', outcome);
      return outcome;
    });
  }
  private async handleMessage(ctx: RequestContext, message: BusMessage, settings: EventIngestConfig, span: TraceSpan): Promise<'ingested' | 'retried' | 'failed'> {
    let data: unknown;
    try {
      const envelope: unknown = JSON.parse(message.body);
      if (typeof envelope !== 'object' || envelope === null || (envelope as { specversion?: unknown }).specversion !== '1.0') throw new DomainError('VALIDATION_FAILED');
      data = (envelope as { data?: unknown }).data;
    } catch { return this.settle(message, settings, false, 'INVALID_ENVELOPE', span); }
    try { await this.publish(ctx, data); await message.ack(); return 'ingested'; } catch (error) {
      const permanent = error instanceof DomainError && error.code === 'VALIDATION_FAILED';
      return this.settle(message, settings, !permanent, permanent ? 'VALIDATION_FAILED' : 'INGEST_FAILED', span);
    }
  }
  private async settle(message: BusMessage, settings: EventIngestConfig, retryable: boolean, reason: string, span?: TraceSpan): Promise<'retried' | 'failed'> {
    const decision = retryDecision(settings.queue, message.attempt, settings.maxAttempts, retryable);
    try { await message.moveTo(decision.queue, decision.action === 'retry' ? decision.attempt : message.attempt, reason); } catch { await message.requeue().catch(() => undefined); }
    // El paso a `fallidos` deja el span con error (solo el código interno) y el evento `dead_lettered`.
    if (decision.action === 'fail' && span) { span.addEvent('dead_lettered'); markSpanError(span, reason); }
    return decision.action === 'retry' ? 'retried' : 'failed';
  }
  async dispatch(ctx: RequestContext, input: unknown) {
    requireRole(ctx, 'system'); validated(dispatchPending, input); await this.ingest(ctx); const now = this.now();
    // Span de lote `webhooks.entregar_lote` (F12d2 T4). Cada entrega con contexto guardado cuelga de su traza original (D-7).
    return withSpan('webhooks.entregar_lote', {}, async (batchSpan) => {
      const deliveries = await this.store.claimPending(now, 100, this.config.timeoutMs * 2);
      batchSpan.setAttribute('fp.batch_size', deliveries.length);
      const contexts = await this.traceContextsOf(deliveries);
      for (const delivery of deliveries) await this.deliver(delivery, now, contexts.get(delivery.eventId));
      return deliveries.length;
    });
  }
  /** Contextos guardados de los eventos del lote. Nunca rompe la entrega: sin almacén, sin columna o ante un fallo, nadie tiene contexto. */
  private async traceContextsOf(deliveries: Delivery[]): Promise<Map<string, string>> {
    if (!deliveries.length || !this.eventLog?.traceContexts) return new Map();
    try { return await this.eventLog.traceContexts([...new Set(deliveries.map((delivery) => delivery.eventId))]); } catch { return new Map(); }
  }
  /** `deliver <eventType>` (CLIENT): hijo del contexto del CONSUMER guardado y enlazado al tick. Un evento sin contexto se entrega igual, sin span propio. */
  private deliver(delivery: Delivery, now: Date, traceparent: string | undefined): Promise<void> {
    if (!traceparent || !contextFromCarrier({ traceparent })) return this.send(delivery, now);
    const eventType = EVENT_TYPE.test(delivery.payload.eventType) ? delivery.payload.eventType : undefined;
    return withSpan(`deliver ${eventType ?? 'unknown'}`, { kind: 'client', parent: { traceparent }, linkToActive: true, attributes: { ...(eventType ? { 'fp.event_type': eventType } : {}) } }, (span) => this.send(delivery, now, span));
  }
  private async send(delivery: Delivery, now: Date, span?: TraceSpan): Promise<void> {
    const subscription = await this.store.getSubscription(delivery.subscriptionId); if (!subscription || !subscription.active) return;
    try {
      await this.policy.assertSafe(subscription.url);
      const secret = this.cipher.decrypt(subscription.encryptedSecret); let body: string; let headers: Record<string, string>;
      if (subscription.apiVersion === '2') {
        // v2: CloudEvents v1.0 firmado con HMAC-SHA256 del cuerpo (sin marca de tiempo), como pide el contrato.
        body = JSON.stringify(buildCloudEvent(delivery.payload, this.config.sourceCode ?? 'gabatair'));
        headers = { 'content-type': 'application/cloudevents+json; charset=utf-8', 'x-webhook-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`, 'x-correlation-id': delivery.payload.correlationId ?? delivery.payload.eventId };
      } else {
        body = JSON.stringify(v1Body(delivery.payload)); const timestamp = Math.floor(now.getTime() / 1000);
        headers = { 'content-type': 'application/json', 'x-flight-signature': `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}` };
      }
      const result = await this.poster.post(subscription.url, body, headers, this.config.timeoutMs);
      span?.setAttribute('http.response.status_code', result);
      if (result >= 200 && result < 300) { span?.setAttribute('fp.outcome', 'delivered'); return this.store.delivered(delivery.id, now); }
      throw new Error('delivery rejected');
    } catch { const schedule = subscription.apiVersion === '2' ? (this.config.backoffMinutesV2 ?? this.config.backoffMinutes) : this.config.backoffMinutes; const attempts = delivery.attempts + 1; const terminal = attempts > schedule.length; span?.setAttribute('fp.outcome', terminal ? 'failed' : 'retry'); markSpanError(span, 'DELIVERY_FAILED'); await this.store.failed(delivery.id, attempts, terminal ? now : retryAt(now, attempts, schedule), terminal, now); }
  }
}
