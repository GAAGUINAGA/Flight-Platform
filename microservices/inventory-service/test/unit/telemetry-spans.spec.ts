import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { trace } from '@opentelemetry/api';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { ALLOWED_ATTRIBUTES } from '@flight-platform/shared/dist/src/telemetry/processors';
import { FixedClock } from '@flight-platform/shared';
import { HoldUseCases } from '../../src/application/hold-use-cases';
import type { InventoryConfig, InventoryTx, UnitOfWork } from '../../src/application/ports';
import { InventoryHold } from '../../src/domain/inventory-hold';

// F12d2 T6: `inventario.expirar_holds` con `fp.batch_size` = holds expirados.
const exporter = new InMemorySpanExporter();
beforeEach(() => { trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })); });
afterEach(() => { trace.disable(); });

const config: InventoryConfig = { holdTtlMinutes: 20, airlineCode: 'FP' };
const hold = (id: string, expiresAt: Date): InventoryHold => new InventoryHold({ id, ownerId: `owner-${id}`, status: 'HELD', expiresAt, idempotencyKey: id, lines: [{ flightInstanceId: 'f1', cabinClass: 'ECONOMY', seats: 2 }] });
const uowOf = (holds: InventoryHold[]): UnitOfWork => ({ run: (fn) => fn({ lockDueHolds: async (now: Date) => holds.filter((item) => item.isDue(now)), updateHoldStatus: async () => true, adjust: async () => undefined } as unknown as InventoryTx) });

describe('F12d2 T6: Inventory', () => {
  it('`inventario.expirar_holds` lleva fp.batch_size con los holds expirados y nada más', async () => {
    const holds = [hold('a', new Date('2026-10-10T10:20:00Z')), hold('b', new Date('2026-10-10T10:20:00Z')), hold('c', new Date('2026-10-10T11:00:00Z'))];
    const uc = new HoldUseCases(uowOf(holds), { publish: async () => undefined }, new FixedClock(new Date('2026-10-10T10:21:00Z')), config);
    expect(await uc.expireHolds({ correlationId: 'c1', role: 'system' }, {})).toBe(2);
    const [span] = exporter.getFinishedSpans();
    expect(exporter.getFinishedSpans()).toHaveLength(1);
    expect(span?.name).toBe('inventario.expirar_holds');
    expect(span?.attributes).toEqual({ 'fp.batch_size': 2 });
    expect(Object.keys(span!.attributes).every((key) => ALLOWED_ATTRIBUTES.has(key))).toBe(true);
  });

  it('un barrido sin holds vencidos registra fp.batch_size 0', async () => {
    const uc = new HoldUseCases(uowOf([hold('a', new Date('2026-10-10T10:20:00Z'))]), { publish: async () => undefined }, new FixedClock(new Date('2026-10-10T10:00:00Z')), config);
    expect(await uc.expireHolds({ correlationId: 'c1', role: 'system' }, {})).toBe(0);
    expect(exporter.getFinishedSpans()[0]?.attributes).toEqual({ 'fp.batch_size': 0 });
  });
});
