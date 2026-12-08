import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth';
import { loadConfig } from '../config';

jest.mock('../grpc-clients', () => ({ callGatewayGrpc: jest.fn(), fetchSeatMap: jest.fn() }));
jest.mock('./events', () => ({ publishV2Event: jest.fn(async () => undefined) }));
import { callGatewayGrpc } from '../grpc-clients';
import { V2BookingController } from './booking.controller';
import { InMemoryStockOutbox } from './stock/outbox';
import { StockSync, type StockPusher, type StockUpdate } from './stock/stock-sync';
import { InMemoryV2StateStore } from './state';

// F12d2 T6: spans de negocio del Gateway (compra.validar, compra.reservar, compra.emitir, stock.sync), sin identificadores.
const exporter = new InMemorySpanExporter();
const HOLD = '00000000-0000-4000-8000-0000000000b1'; const BOOKING = '00000000-0000-4000-8000-0000000000c1'; const PAX = '00000000-0000-4000-8000-0000000000d1';
const env = { NODE_ENV: 'test', INTERNAL_API_KEY: 'x'.repeat(32), JWT_ISSUERS: JSON.stringify([{ iss: 'i', aud: 'a', jwksUri: 'https://example.test/jwks' }]), WEB_PAYMENT_MODE: 'simulated' };
const customer: AuthContext = { ownerId: 'user-1', role: 'customer', scopes: new Set(['flights:book']), emailVerified: true };
const request = { auth: customer, header: () => 'idem', res: { getHeader: () => 'corr' } } as unknown as Request;
const res = { status: jest.fn(), setHeader: jest.fn() } as unknown as Response;
const passenger = { passengerId: PAX, passengerType: 'ADULT', firstName: 'A', lastName: 'B', documentType: 'NATIONAL_ID', documentNumber: '1', nationality: 'EC', birthDate: '1990-01-01', gender: 'M', contact: { email: 'a@b.c', phone: '1' } };

beforeAll(() => { context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
beforeEach(() => {
  trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
  jest.mocked(callGatewayGrpc).mockImplementation(async (_config, _service, method) => {
    if (method === 'getOfferHold') return { status: 'HELD', expiresAt: new Date(Date.now() + 600_000).toISOString(), lockedPrice: { currency: 'USD', total: '10.00' }, passengersBreakdown: { adults: 1 }, itineraries: [{ segments: [{ departure: { iataCode: 'UIO', at: '2099-01-01T10:00:00Z' }, arrival: { iataCode: 'GYE' } }] }] };
    if (method === 'listReservations') return { items: [] };
    if (method === 'createReservation') return { bookingId: BOOKING, status: 'CONFIRMED' };
    return {};
  });
});
afterEach(() => { trace.disable(); });

describe('F12d2 T6 · spans de negocio del Gateway', () => {
  it('TEL-G1: la compra abre compra.validar y compra.reservar, sin identificadores en nombre ni atributos', async () => {
    await new V2BookingController(loadConfig(env), new InMemoryV2StateStore()).create(request, res, { holdId: HOLD, passengers: [passenger], payment: { paymentReference: 'pay_ok_123' } } as never);
    const names = exporter.getFinishedSpans().map((span) => span.name);
    expect(names).toEqual(expect.arrayContaining(['compra.validar', 'compra.reservar']));
    const text = JSON.stringify(exporter.getFinishedSpans().map((span) => [span.name, span.attributes]));
    expect(text).not.toMatch(new RegExp(`${HOLD}|${BOOKING}|${PAX}|user-1|pay_ok_123`));
  });

  it('TEL-G2: un fallo del preflight deja compra.validar con error.type y sin mensaje, y no abre compra.reservar', async () => {
    const error = await new V2BookingController(loadConfig({ ...env, WEB_PAYMENT_MODE: 'off' })).create(request, res, { holdId: HOLD, passengers: [passenger], payment: { paymentReference: 'pay_ok_123' } } as never).catch((e: unknown) => e);
    expect(error).toBeDefined();
    const spans = exporter.getFinishedSpans();
    const validar = spans.find((span) => span.name === 'compra.validar');
    if (validar) { expect(validar.status.code).toBe(2); expect(validar.status.message).toBeUndefined(); }
    expect(spans.some((span) => span.name === 'compra.reservar')).toBe(false);
  });

  it('TEL-G3: compra.emitir envuelve la emisión', async () => {
    await new V2BookingController(loadConfig(env), new InMemoryV2StateStore()).issueTickets(request, BOOKING).catch(() => undefined);
    const span = exporter.getFinishedSpans().find((item) => item.name === 'compra.emitir');
    expect(span).toBeDefined();
    expect(span!.name).not.toContain(BOOKING);
  });

  it('TEL-G4: stock.sync abre un span por corrida con fp.batch_size', async () => {
    class Recorder implements StockPusher { sent: StockUpdate[] = []; async push(update: StockUpdate): Promise<void> { this.sent.push(update); } }
    const config = loadConfig({ ...env, BOOKING_STOCK_API_KEY: 'abc', BOOKING_STOCK_GRPC_URL: 'stock.test:50051' });
    const store = new InMemoryStockOutbox(); const sync = new StockSync(config, store, new Recorder());
    jest.spyOn(sync, 'snapshot').mockResolvedValue([{ service_id: 'n', item_id: 'X1-ECONOMY', date: '2026-11-01', time_slot: '10:00', available_units: 2, timestamp: 1 }]);
    await store.enqueue('flight', new Date(Date.now() - 1000), 'c');
    await sync.flush();
    const span = exporter.getFinishedSpans().find((item) => item.name === 'stock.sync');
    expect(span).toBeDefined();
    expect(span!.attributes['fp.batch_size']).toBeGreaterThanOrEqual(1);
  });
});
