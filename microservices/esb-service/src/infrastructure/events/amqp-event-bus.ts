import { Buffer } from 'node:buffer';
import { clearTimeout, setTimeout } from 'node:timers';
import { contextFromCarrier, currentTraceCarrier, markSpanError, withSpan, type TraceCarrier, type TraceSpan } from '@flight-platform/shared';
import amqp from 'amqplib';
import type { BusSession, EventBus, OutboxRow, PublishReport } from '../../application/event-ports';
import { BusUnavailableError, type Topology } from '../../domain/events';

type Connection = Awaited<ReturnType<typeof amqp.connect>>;
type ConfirmChannel = Awaited<ReturnType<Connection['createConfirmChannel']>>;
const CONFIRM_TIMEOUT_MS = 10_000;

const withTimeout = <T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => { onTimeout(); reject(new BusUnavailableError()); }, ms);
  promise.then((value) => { clearTimeout(timer); resolve(value); }, (error: unknown) => { clearTimeout(timer); reject(error); });
});

/** Declara exchange, colas y enlaces (idempotente). El ESB es el único que declara la topología (ADR-F12b-05). */
export async function assertTopology(channel: { assertExchange(name: string, type: string, options: object): Promise<unknown>; assertQueue(name: string, options: object): Promise<unknown>; bindQueue(queue: string, exchange: string, key: string): Promise<unknown> }, topology: Topology): Promise<void> {
  await channel.assertExchange(topology.exchange, 'topic', { durable: true });
  for (const queue of topology.queues) {
    await channel.assertQueue(queue.name, { durable: queue.durable, ...(queue.args ? { arguments: queue.args } : {}) });
    for (const key of queue.bindings ?? []) await channel.bindQueue(queue.name, topology.exchange, key);
  }
}

/** Sesión de publicación sobre un canal con confirmación (exportada para la prueba unitaria con un canal falso). */
export class AmqpSession implements BusSession {
  constructor(private readonly connection: Connection, private readonly channel: ConfirmChannel, private readonly exchange: string, private readonly returned: Set<string>) {}

  /** Publica cada fila como mensaje persistente con confirmación del broker. Un mensaje sin cola de destino (`mandatory`) se informa `UNROUTABLE`. */
  async publish(rows: OutboxRow[]): Promise<PublishReport> {
    const report: PublishReport = { published: [], failed: [] };
    const finishers = new Map<number, (code?: string) => void>();
    const settled = rows.map((row) => {
      const stored = storedContext(row);
      // Sin contexto guardado (telemetría apagada al ingresar) no hay span hijo ni cabeceras nuevas: el mensaje es el de siempre.
      if (!stored) return this.publishRow(row, report, undefined, finishers);
      // `publish <eventType>` (PRODUCER): hijo del contexto guardado al ingresar y enlazado a la traza del tick que lo publica (F12d2 T2).
      return withSpan(`publish ${row.routingKey}`, {
        kind: 'producer', parent: stored, linkToActive: true,
        attributes: { 'messaging.system': 'rabbitmq', 'messaging.destination.name': this.exchange, 'messaging.operation.type': 'publish', 'messaging.message.id': row.eventId, 'fp.event_type': row.routingKey }
      }, (span) => this.publishRow(row, report, span, finishers));
    });
    let timedOut = false;
    await Promise.race([Promise.all(settled), new Promise<void>((resolve) => setTimeout(() => { timedOut = true; resolve(); }, CONFIRM_TIMEOUT_MS).unref())]);
    // Las filas sin confirmación se cierran por su propio `finish` (así también termina su span PRODUCER).
    if (timedOut) for (const row of rows) finishers.get(row.seq)?.('CONFIRM_TIMEOUT');
    return report;
  }

  private publishRow(row: OutboxRow, report: PublishReport, span: TraceSpan | undefined, finishers: Map<number, (code?: string) => void>): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = (code?: string): void => {
        if (done) return;
        done = true;
        const failure = code ?? (this.returned.has(row.eventId) ? 'UNROUTABLE' : undefined);
        if (failure) report.failed.push({ seq: row.seq, code: failure }); else report.published.push(row.seq);
        markSpanError(span, failure);
        resolve();
      };
      finishers.set(row.seq, finish);
      // Con el span PRODUCER activo, `currentTraceCarrier()` es su `traceparent`: va solo en las cabeceras AMQP (RabbitMQ es interno), nunca en el CloudEvent.
      const injected = span ? currentTraceCarrier() : undefined;
      try {
        this.channel.publish(this.exchange, row.routingKey, Buffer.from(JSON.stringify(row.envelope), 'utf8'), {
          persistent: true, mandatory: true, messageId: row.eventId, type: row.routingKey, contentType: 'application/cloudevents+json',
          // `correlation_id` (contrato v2 §6) solo viaja con el contexto de traza: con la telemetría apagada el mensaje es idéntico al de `main` (ADR-F12d2-01).
          ...(injected ? { correlationId: row.envelope.correlationid } : {}),
          headers: { 'x-correlation-id': row.envelope.correlationid, 'x-intento': 0, ...(injected ? { traceparent: injected.traceparent, ...(injected.tracestate ? { tracestate: injected.tracestate } : {}) } : {}) }
        }, (error) => finish(error ? 'CONFIRM_NACK' : undefined));
      } catch { finish('BROKER_UNAVAILABLE'); }
    });
  }

  async close(): Promise<void> {
    await this.channel.close().catch(() => undefined);
    await this.connection.close().catch(() => undefined);
  }
}

/** Contexto de traza guardado en el sobre al ingresar (extensión `traceparent` de CloudEvents); `undefined` si no hay o no es válido. */
function storedContext(row: OutboxRow): TraceCarrier | undefined {
  const { traceparent, tracestate } = row.envelope;
  const carrier: TraceCarrier | undefined = typeof traceparent === 'string' ? { traceparent, ...(typeof tracestate === 'string' ? { tracestate } : {}) } : undefined;
  return carrier && contextFromCarrier(carrier) ? carrier : undefined;
}

/** Bus sobre RabbitMQ (amqplib). Abre la conexión solo durante una corrida: no hay consumidores permanentes (ADR-F12b-04). */
export class AmqpEventBus implements EventBus {
  constructor(private readonly url: string, private readonly topology: Topology, private readonly connectTimeoutMs: number) {}

  async open(): Promise<BusSession> {
    let connection: Connection | undefined;
    try {
      const connecting = amqp.connect(this.url);
      connection = await withTimeout(connecting, this.connectTimeoutMs, () => { void connecting.then((late) => late.close()).catch(() => undefined); });
      connection.on('error', () => undefined);
      const channel = await connection.createConfirmChannel();
      channel.on('error', () => undefined);
      const returned = new Set<string>();
      channel.on('return', (message) => { const id = message.properties.messageId; if (typeof id === 'string') returned.add(id); });
      await assertTopology(channel, this.topology);
      return new AmqpSession(connection, channel, this.topology.exchange, returned);
    } catch (thrown) {
      await connection?.close().catch(() => undefined);
      throw thrown instanceof BusUnavailableError ? thrown : new BusUnavailableError();
    }
  }

  async ping(): Promise<boolean> {
    try { await (await this.open()).close(); return true; } catch { return false; }
  }
}
