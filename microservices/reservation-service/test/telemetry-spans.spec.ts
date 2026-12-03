import { afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { ALLOWED_ATTRIBUTES } from '@flight-platform/shared/dist/src/telemetry/processors';
import { CreateReservation } from '../src/application/create-reservation';
import { InMemoryReservationStore } from '../src/application/reservation-store';
import { ResumePending } from '../src/application/resume-pending';
import { FakeAncillariesPort, FakeEventPublisher, FakeInventoryPort, FakePaymentVerifier, FakePricingPort, FakeTicketingPort } from '../src/infrastructure/clients/fakes';

// F12d2 T6: spans de negocio de Reservation (`reserva.crear` con `precio`, `inventario`, `pago_simulado` y `persistir`; `reserva.reanudar_pendiente`).
const exporter = new InMemorySpanExporter();
beforeAll(() => { context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
beforeEach(() => { trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })); });
afterEach(() => { trace.disable(); });
const find = (name: string): ReadableSpan => { const found = exporter.getFinishedSpans().find((span) => span.name === name); if (!found) throw new Error(`falta el span ${name}`); return found; };

const passenger = { passengerId: '00000000-0000-4000-8000-000000000002', passengerType: 'ADULT', birthDate: '1990-01-01' };
function world() {
  const pricing = new FakePricingPort();
  pricing.holds.set('hold', { holdId: 'hold', ownerId: 'owner', status: 'HELD', expiresAt: '2099-01-01T00:00:00.000Z', lockedPrice: { currency: 'USD', total: '100.00' }, passengersBreakdown: { adults: 1, youths: 0, children: 0, infants: 0 }, itineraries: [{ itineraryId: '00000000-0000-4000-8000-000000000003', segments: [{ segmentId: '00000000-0000-4000-8000-000000000004' }], pricingOptions: [{ cabinClass: 'ECONOMY', baggageAllowance: { checkedBaggageIncluded: 0 } }] }] } as never);
  const store = new InMemoryReservationStore(); const payment = new FakePaymentVerifier(); const ancillaries = new FakeAncillariesPort(); const inventory = new FakeInventoryPort(); const ticketing = new FakeTicketingPort(); const events = new FakeEventPublisher();
  return { store, ticketing, create: new CreateReservation(store, pricing, payment, ancillaries, inventory, ticketing, events), resume: new ResumePending(store, payment, events, ancillaries, inventory, ticketing, pricing) };
}
const book = (create: CreateReservation, deferIssuanceFailure = false) => create.execute({ ownerId: 'owner', holdId: 'hold', passengers: [passenger], payment: { paymentReference: 'pay_ok_telemetry' }, idempotencyKey: 'key-telemetry', deferIssuanceFailure });

describe('F12d2 T6: Reservation', () => {
  it('`reserva.crear` tiene como hijos `precio`, `pago_simulado`, `persistir` e `inventario`, sin identificadores ni atributos fuera de la lista blanca', async () => {
    await book(world().create);
    const parent = find('reserva.crear');
    for (const child of ['precio', 'pago_simulado', 'persistir', 'inventario']) {
      const span = find(child);
      expect(span.spanContext().traceId).toBe(parent.spanContext().traceId);
      expect(span.parentSpanContext?.spanId).toBe(parent.spanContext().spanId);
    }
    // Orden de las etapas de la saga: precio → pago → persistir → inventario.
    const order = exporter.getFinishedSpans().map((span) => span.name).filter((name) => name !== 'reserva.crear');
    expect(order).toEqual(['precio', 'pago_simulado', 'persistir', 'inventario']);
    for (const span of exporter.getFinishedSpans()) {
      expect(Object.keys(span.attributes).filter((key) => !ALLOWED_ATTRIBUTES.has(key))).toEqual([]);
      expect(span.name).not.toMatch(/[0-9a-f]{8}-|pay_ok|owner|hold/i);
    }
  });

  it('un rechazo del pago deja `reserva.crear` con error y no abre `persistir`', async () => {
    const w = world();
    await expect(w.create.execute({ ownerId: 'owner', holdId: 'hold', passengers: [passenger], payment: { paymentReference: 'pay_fail_telemetry' }, idempotencyKey: 'key-fail' })).rejects.toBeDefined();
    expect(find('reserva.crear').status.code).toBe(2);
    expect(find('pago_simulado').status.code).toBe(2);
    expect(exporter.getFinishedSpans().some((span) => span.name === 'persistir')).toBe(false);
  });

  it('`reserva.reanudar_pendiente` abre un span por reserva reintentada', async () => {
    const w = world(); w.ticketing.failAlways = true;
    expect((await book(w.create, true)).status).toBe('TICKET_ISSUING');
    exporter.reset(); w.ticketing.failAlways = false;
    expect(await w.resume.execute({ limit: 10 })).toEqual({ resumedCount: 1 });
    const span = find('reserva.reanudar_pendiente');
    expect(span.attributes).toEqual({});
    expect(exporter.getFinishedSpans().filter((item) => item.name === 'reserva.reanudar_pendiente')).toHaveLength(1);
  });
});
