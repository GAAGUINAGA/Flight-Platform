import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { trace } from '@opentelemetry/api';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { TicketUseCases } from '../../src/application/ticket-use-cases';
import type { TicketStore } from '../../src/application/ports';

// F12d2 T6: `ticket.emitir`, sin identificadores en el nombre ni en los atributos.
const exporter = new InMemorySpanExporter();
beforeEach(() => { trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })); });
afterEach(() => { trace.disable(); });

const input = { bookingId: '00000000-0000-4000-8000-000000000001', ownerId: 'owner-1', requestId: '00000000-0000-4000-8000-000000000002', passengers: [{ passengerId: 'p1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Prueba' }], itineraries: [{ itineraryId: 'i1', segments: [{ segmentId: 's1' }] }] };

describe('F12d2 T6: Ticketing', () => {
  it('`ticket.emitir` envuelve la emisión y no lleva atributos', async () => {
    const store = { issue: async () => [{ props: { status: 'ISSUED' } }] } as unknown as TicketStore;
    const result = await new TicketUseCases(store, { prefix: '999', failMode: 'none' }).issue({ correlationId: 'c', role: 'system' }, input);
    expect(result).toHaveLength(1);
    const spans = exporter.getFinishedSpans();
    expect(spans.map((span) => span.name)).toEqual(['ticket.emitir']);
    expect(spans[0]?.attributes).toEqual({});
  });

  it('un fallo de emisión deja el span con error y solo su tipo', async () => {
    const store = { issue: async () => { throw new Error('boom con datos de 00000000-0000-4000-8000-000000000001'); } } as unknown as TicketStore;
    await expect(new TicketUseCases(store, { prefix: '999', failMode: 'none' }).issue({ correlationId: 'c', role: 'system' }, input)).rejects.toThrow();
    const [span] = exporter.getFinishedSpans();
    expect(span?.status.code).toBe(2);
    expect(span?.attributes).toEqual({ 'error.type': 'Error' });
    expect(JSON.stringify(span?.status)).not.toContain('boom');
  });
});
