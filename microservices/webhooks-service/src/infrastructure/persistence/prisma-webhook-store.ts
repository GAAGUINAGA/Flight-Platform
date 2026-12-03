import { Prisma, PrismaClient } from './prisma-client/client';
import { EventLog, WebhookStore } from '../../application/ports';
import { Delivery, StoredEvent, Subscription, subscriberOwners, WebhookPayload } from '../../domain/webhook';
import { table } from './schema';
const DELIVERIES = table('deliveries');
const sub = (row: { id: string; ownerId: string; url: string; events: string[]; encryptedSecret: string; active: boolean; apiVersion: string; createdAt: Date }): Subscription => ({ ...row, events: row.events as Subscription['events'] });
const delivery = (row: { id: string; eventId: string; subscriptionId: string; payload: Prisma.JsonValue; status: string; attempts: number; nextAttemptAt: Date }): Delivery => ({ ...row, payload: row.payload as unknown as WebhookPayload, status: row.status as Delivery['status'] });
export class PrismaWebhookStore implements WebhookStore, EventLog { constructor(private readonly prisma: PrismaClient) {} async createSubscription(input: Subscription) { return sub(await this.prisma.subscription.create({ data: input })); } async listSubscriptions(ownerId: string) { return (await this.prisma.subscription.findMany({ where: { ownerId }, orderBy: { createdAt: 'asc' } })).map(sub); } async deleteSubscription(id: string, ownerId: string) { const row = await this.prisma.subscription.deleteMany({ where: { id, ownerId } }); return row.count === 1; }
  // D1: un recurso <clientId>~<usuario> también entrega a las suscripciones del cliente (<clientId>). Los dueños de v1 no contienen `~`.
  async activeFor(ownerId: string, eventType: string) { return (await this.prisma.subscription.findMany({ where: { ownerId: { in: subscriberOwners(ownerId) }, active: true, events: { has: eventType } } })).map(sub); }
  async getSubscription(id: string) { const row = await this.prisma.subscription.findUnique({ where: { id } }); return row ? sub(row) : null; } async createDeliveries(eventId: string, payload: WebhookPayload, subscriptionIds: string[], now: Date) { if (subscriptionIds.length) await this.prisma.delivery.createMany({ data: subscriptionIds.map((subscriptionId) => ({ eventId, subscriptionId, payload: payload as unknown as Prisma.InputJsonValue, status: 'PENDING', nextAttemptAt: now })), skipDuplicates: true }); } async claimPending(now: Date, limit: number, processingTimeoutMs: number) { const staleBefore = new Date(now.getTime() - processingTimeoutMs); return this.prisma.$transaction(async (tx) => { const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM ${DELIVERIES} WHERE (status = 'PENDING' AND next_attempt_at <= ${now}) OR (status = 'PROCESSING' AND next_attempt_at <= ${staleBefore}) ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT ${limit}`); if (!rows.length) return []; await tx.delivery.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: 'PROCESSING' } }); return (await tx.delivery.findMany({ where: { id: { in: rows.map((r) => r.id) } } })).map(delivery); }); } async delivered(id: string, now: Date) { await this.prisma.delivery.update({ where: { id }, data: { status: 'DELIVERED', deliveredAt: now } }); } async failed(id: string, attempts: number, nextAttemptAt: Date, terminal: boolean, now: Date) { await this.prisma.delivery.update({ where: { id }, data: { status: terminal ? 'FAILED' : 'PENDING', attempts, nextAttemptAt, lastAttemptAt: now } }); }
  async recordEvent(input: { eventId: string; ownerId: string; eventType: string; occurredAt: Date; apiVersion: string; correlationId?: string; data: Record<string, unknown>; traceContext?: string }): Promise<number> {
    // `trace_context` solo se escribe si hay contexto: con la telemetría apagada la sentencia es la de siempre y la columna queda NULL (ADR-F12d2-02).
    await this.prisma.event.createMany({ data: [{ eventId: input.eventId, ownerId: input.ownerId, eventType: input.eventType, occurredAt: input.occurredAt, apiVersion: input.apiVersion, correlationId: input.correlationId, data: input.data as Prisma.InputJsonValue, ...(input.traceContext ? { traceContext: input.traceContext } : {}) }], skipDuplicates: true });
    return Number((await this.prisma.event.findUniqueOrThrow({ where: { eventId: input.eventId }, select: { seq: true } })).seq);
  }
  async traceContexts(eventIds: string[]): Promise<Map<string, string>> {
    if (!eventIds.length) return new Map();
    const rows = await this.prisma.event.findMany({ where: { eventId: { in: eventIds }, traceContext: { not: null } }, select: { eventId: true, traceContext: true } });
    return new Map(rows.flatMap((row) => (row.traceContext ? [[row.eventId, row.traceContext] as const] : [])));
  }
  async listEvents(input: { ownerPrefix: string; afterSeq?: number; limit: number; eventType?: string }): Promise<{ items: StoredEvent[]; total: number }> {
    const owner = { OR: [{ ownerId: input.ownerPrefix }, { ownerId: { startsWith: `${input.ownerPrefix}~` } }] };
    const where = { AND: [owner, ...(input.eventType ? [{ eventType: input.eventType }] : [])] };
    const [rows, total] = await Promise.all([
      this.prisma.event.findMany({ where: { AND: [where, ...(input.afterSeq ? [{ seq: { gt: BigInt(input.afterSeq) } }] : [])] }, orderBy: { seq: 'asc' }, take: input.limit, omit: { traceContext: true } }),
      this.prisma.event.count({ where })
    ]);
    return { total, items: rows.map((row) => ({ seq: Number(row.seq), eventId: row.eventId, ownerId: row.ownerId, eventType: row.eventType, occurredAt: row.occurredAt.toISOString(), apiVersion: row.apiVersion, ...(row.correlationId ? { correlationId: row.correlationId } : {}), data: row.data as Record<string, unknown> })) };
  }
}
