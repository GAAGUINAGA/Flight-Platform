/* global __dirname, fetch, URL, RequestInit */
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { GatewayClient } from '../src/application/gateway-client';
import { MobileService, originLocalDate } from '../src/application/mobile-service';
import { createApp, guardOutput } from '../src/infrastructure/app';
import { contractValidator } from '../src/infrastructure/contract-validator';
import { HttpGateway } from '../src/infrastructure/http-gateway';
import { MemoryLogger } from '../src/infrastructure/logger';
import { RateLimiter } from '../src/infrastructure/rate-limiter';
import { NoopTelemetry } from '../src/infrastructure/telemetry/noop-telemetry';
import { baseConfig, FakeClock, verifier } from './helpers';

/**
 * H7.1 (auditoría MOVIL #7): la identidad compara la fecha LOCAL del origen (tabla de zonas del BFF), nunca la fecha UTC. Adaptador REAL contra un servidor `node:http`.
 */
jest.setTimeout(60_000);
const searchBody = { itineraries: [{ origin: 'UIO', destination: 'GYE', departureDate: '2027-01-10' }], passengers: { adults: 1 } };
const pricing = { cabinClass: 'ECONOMY', fareBrand: 'BASIC', availableSeats: 9, fareRules: { isRefundable: false, isChangeable: true }, baggageAllowance: { personalItemIncluded: true, carryOnIncluded: 1, checkedBaggageIncluded: 0 },
  extraCheckedBaggagePrice: { currency: 'USD', total: '30.00' }, pricePerPassengerType: [{ passengerType: 'ADULT', price: { currency: 'USD', total: '120.00' } }] };
const segment = { segmentId: 's1', flightNumber: 'GA101', marketingCarrier: 'GA', operatingCarrier: 'GA', departure: { iataCode: 'UIO', at: '2027-01-10T10:00:00-05:00', terminal: null }, arrival: { iataCode: 'GYE', at: '2027-01-10T10:55:00-05:00' }, layoverMinutes: null, aircraft: 'A320', durationMinutes: 55, status: null };
const itinerary = { itineraryId: 'i1', totalDurationMinutes: 55, stopsCount: 0, segments: [segment], pricingOptions: [pricing] };
const offer = { offerId: 'o1', airline: { code: 'GA', name: 'GabatAIR' }, grandTotal: { currency: 'USD', total: '120.00' }, itineraries: [itinerary] };
const search = (changes: Record<string, unknown> = {}): unknown => ({ totalOffers: 1, offers: [{ ...offer, ...changes }] });
const withPricing = (changes: Record<string, unknown>): unknown => search({ itineraries: [{ ...itinerary, pricingOptions: [{ ...pricing, ...changes }] }] });
const withSegment = (changes: Record<string, unknown>): unknown => search({ itineraries: [{ ...itinerary, segments: [{ ...segment, ...changes }] }] });
const statusGood = { flightNumber: 'GA101', date: '2027-01-10', marketingCarrier: 'GA', operatingCarrier: 'GA', status: 'SCHEDULED', delayMinutes: 0, departure: { iataCode: 'UIO', scheduledAt: '2027-01-10T10:00:00-05:00' }, arrival: { iataCode: 'GYE', scheduledAt: '2027-01-10T10:55:00-05:00' } };
const withStatus = (changes: Record<string, unknown>): unknown => ({ ...statusGood, ...changes });

let server: Server; let target = 0; let reply: { status: number; body: string; headers?: Record<string, string> } = { status: 200, body: '{}' };
beforeAll(async () => {
  server = createServer((_req, res) => { res.writeHead(reply.status, { 'Content-Type': 'application/json', ...(reply.headers ?? {}) }); res.end(reply.body); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)); target = (server.address() as AddressInfo).port;
});
afterAll(async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); });

async function run(call: (http: ReturnType<typeof request>) => request.Test, gatewayBody: unknown, gatewayStatus = 200, headers?: Record<string, string>): Promise<{ status: number; body: Record<string, unknown>; header: Record<string, string>; log: MemoryLogger['entries'][number] }> {
  reply = { status: gatewayStatus, body: typeof gatewayBody === 'string' ? gatewayBody : JSON.stringify(gatewayBody), ...(headers ? { headers } : {}) };
  const config = { ...baseConfig, gatewayTimeoutMs: 2000, gatewayColdTimeoutMs: 2000, rateLimitPublicPerMin: 100000 }; const clock = new FakeClock(); const telemetry = new NoopTelemetry(); const logger = new MemoryLogger();
  const real = new HttpGateway('http://127.0.0.1:1', ((url: URL | string, init?: RequestInit) => fetch(String(url).replace('127.0.0.1:1', `127.0.0.1:${target}`), init)) as typeof fetch, 1_000_000);
  const client = new GatewayClient(real, { timeoutMs: 2000, coldTimeoutMs: 2000, coldAfterMs: config.gatewayColdAfterMs }, clock, telemetry);
  const service = new MobileService(client, { minAppVersion: config.minAppVersion, envName: config.envName, checkIn: { openHours: 48, closeMinutes: 60 }, testPaymentScenarios: false }, clock, config.healthDeepTimeoutMs);
  const app = await createApp({ config, service, gateway: client, verifier, logger, limiter: new RateLimiter(() => clock.now()), telemetry, clock }); await app.init();
  try { const res = await call(request(app.getHttpServer())); return { status: res.status, body: res.body as Record<string, unknown>, header: res.header as Record<string, string>, log: logger.entries[0] }; } finally { await app.close(); }
}
// Con el Gateway "tibio" (la instancia nueva ya cuenta como fría: los 502 de cuerpo son 502 en ambos modos), basta una petición.
const searchCall = (http: ReturnType<typeof request>): request.Test => http.post('/mobile/v1/flights/search').set('X-Device-Fingerprint', 'device-fingerprint-0001').send(searchBody);
const statusCall = (http: ReturnType<typeof request>): request.Test => http.get('/mobile/v1/flights/GA101/status?date=2027-01-10');
const bad = (seen: { status: number; body: Record<string, unknown> }): { status: number; code: string | undefined } => ({ status: seen.status, code: (seen.body.error as { code?: string } | undefined)?.code });
const BAD = { status: 502, code: 'BAD_GATEWAY' };


const SEARCH = (origin: string, destination: string, departureDate: string): unknown => ({ itineraries: [{ origin, destination, departureDate }], passengers: { adults: 1 } });
const call = (body: unknown) => (http: ReturnType<typeof request>): request.Test => http.post('/mobile/v1/flights/search').set('X-Device-Fingerprint', 'device-fingerprint-0001').send(body);
/** Una oferta cuyo primer tramo sale en `at` (UTC con Z, como el Gateway real) desde `from` hacia `to`. */
const offerAt = (from: string, to: string, at: string): unknown => search({ itineraries: [{ ...itinerary, segments: [{ ...segment, departure: { iataCode: from, at, terminal: null }, arrival: { iataCode: to, at: '2027-01-12T12:00:00Z' } }] }] });
const statusAt = (from: string, scheduledAt: string, date: string): unknown => withStatus({ date, departure: { iataCode: from, scheduledAt }, arrival: { iataCode: 'GYE', scheduledAt: '2027-01-12T12:00:00Z' } });

describe('H7.1 · E03: la hora en UTC se convierte a la fecha local del ORIGEN antes de comparar', () => {
  it.each([
    ['UIO 22:00 local (03:00Z del día siguiente)', 'UIO', 'GYE', '2027-01-10', '2027-01-11T03:00:00.000Z'],
    ['LIM 20:30 local, el caso de audit-7 (01:30Z del día siguiente)', 'LIM', 'MAD', '2027-01-22', '2027-01-23T01:30:00.000Z'],
    ['MAD (UTC+1) 00:30 local = 23:30Z del día ANTERIOR', 'MAD', 'LIM', '2027-01-10', '2027-01-09T23:30:00Z'],
    ['UIO 23:59 local, último minuto del día (04:59Z)', 'UIO', 'GYE', '2027-01-10', '2027-01-11T04:59:00Z'],
    ['UIO 00:00 local, primer minuto del día (05:00Z)', 'UIO', 'GYE', '2027-01-10', '2027-01-10T05:00:00Z'],
    ['MAD 23:59 local (22:59Z)', 'MAD', 'LIM', '2027-01-10', '2027-01-10T22:59:00Z'],
    ['MAD 00:00 local (23:00Z del día anterior)', 'MAD', 'LIM', '2027-01-10', '2027-01-09T23:00:00Z'],
    ['GPS (Galápagos, UTC−6) 22:00 local (04:00Z del día siguiente)', 'GPS', 'UIO', '2027-01-10', '2027-01-11T04:00:00Z']
  ])('%s → 200', async (_n, from, to, date, at) => {
    const seen = await run(call(SEARCH(from, to, date)), offerAt(from, to, at)); expect(seen.status).toBe(200); expect(seen.log.contractViolation).toBeUndefined();
  });
  it.each([
    ['UIO 23:59 del día ANTERIOR (04:59Z del mismo día)', 'UIO', 'GYE', '2027-01-10', '2027-01-10T04:59:00Z'],
    ['UIO 00:00 del día SIGUIENTE (05:00Z)', 'UIO', 'GYE', '2027-01-10', '2027-01-11T05:00:00Z'],
    ['MAD 23:00Z = 00:00 del día siguiente', 'MAD', 'LIM', '2027-01-10', '2027-01-10T23:00:00Z'],
    ['MAD 22:59Z del día anterior = 23:59 del día anterior', 'MAD', 'LIM', '2027-01-10', '2027-01-09T22:59:00Z']
  ])('%s → 502 identity:departureDate', async (_n, from, to, date, at) => {
    const seen = await run(call(SEARCH(from, to, date)), offerAt(from, to, at)); expect(bad(seen)).toEqual(BAD); expect(seen.log.contractViolation).toBe('identity:departureDate');
  });
});

describe('H7.1 · E05: la misma regla en la fecha local de departure.scheduledAt', () => {
  it.each([
    ['UIO 22:00 local (03:00Z del día siguiente)', 'UIO', '2027-01-11T03:00:00Z'], ['LIM 20:30 local', 'LIM', '2027-01-11T01:30:00.000Z'], ['MAD 00:30 local (23:30Z del día anterior)', 'MAD', '2027-01-09T23:30:00Z'],
    ['UIO 23:59 local', 'UIO', '2027-01-11T04:59:00Z'], ['UIO 00:00 local', 'UIO', '2027-01-10T05:00:00Z']
  ])('%s → 200', async (_n, from, at) => {
    const seen = await run(statusCall, statusAt(from, at, '2027-01-10')); expect(seen.status).toBe(200); expect(seen.log.contractViolation).toBeUndefined();
  });
  it.each([['UIO 04:59Z (23:59 del día anterior)', 'UIO', '2027-01-10T04:59:00Z'], ['UIO 05:00Z del día siguiente (00:00 del 11)', 'UIO', '2027-01-11T05:00:00Z']])('%s → 502 identity:scheduledAt', async (_n, from, at) => {
    const seen = await run(statusCall, statusAt(from, at, '2027-01-10')); expect(bad(seen)).toEqual(BAD); expect(seen.log.contractViolation).toBe('identity:scheduledAt');
  });
});

describe('H7.1 · aeropuerto de origen fuera de la tabla de zonas', () => {
  it('E05: origen desconocido → 502 identity:originZone (nunca una comparación en UTC), sin valores en el registro', async () => {
    for (const at of ['2027-01-10T10:00:00Z', '2027-01-10T10:00:00-05:00']) {
      const seen = await run(statusCall, statusAt('ZZZ', at, '2027-01-10')); expect(bad(seen)).toEqual(BAD); expect(seen.log.contractViolation).toBe('identity:originZone'); expect(JSON.stringify(seen.log)).not.toContain('ZZZ');
    }
  });
  it('originLocalDate: zona desconocida o ausente lanza 502; instante ilegible da undefined; la fecha UTC nunca se usa', () => {
    for (const origin of ['ZZZ', '', undefined, null, 7, 'constructor', '__proto__']) expect(() => originLocalDate('2027-01-10T10:00:00Z', origin)).toThrow();
    expect(originLocalDate('abc', 'UIO')).toBeUndefined(); expect(originLocalDate(undefined, 'UIO')).toBeUndefined();
    expect(originLocalDate('2027-01-11T03:00:00Z', 'UIO')).toBe('2027-01-10'); expect(originLocalDate('2027-01-09T23:30:00Z', 'MAD')).toBe('2027-01-10');
  });
});

describe('H7.1 · barrido: cada aeropuerto de la tabla con desfase fijo en enero, alrededor de su medianoche local', () => {
  const OFFSET_HOURS: Record<string, number> = { UIO: -5, GYE: -5, LIM: -5, BOG: -5, MIA: -5, GPS: -6, MAD: 1 }; // enero de 2027: ninguno de estos estados está en horario de verano
  const cases: Array<[string, string, boolean]> = [];
  for (const [iata, hours] of Object.entries(OFFSET_HOURS)) {
    for (const midnight of ['2027-01-10', '2027-01-11']) {
      const utcMidnight = Date.parse(`${midnight}T00:00:00Z`) - hours * 3_600_000; // el instante UTC de la medianoche local de `midnight`
      for (let step = -6; step <= 6; step += 1) {
        const instant = utcMidnight + step * 1_800_000; const localDay = new Date(instant + hours * 3_600_000).toISOString().slice(0, 10);
        cases.push([iata, new Date(instant).toISOString(), localDay === '2027-01-10']);
      }
    }
  }
  it(`${cases.length} instantes en UTC con Z: 200 si y solo si el día local del origen es el pedido`, async () => {
    const wrong: string[] = [];
    for (const [from, at, expected] of cases) {
      const to = from === 'MAD' ? 'LIM' : 'MAD';
      const seen = await run(call(SEARCH(from, to, '2027-01-10')), offerAt(from, to, at));
      if ((seen.status === 200) !== expected || (!expected && seen.log.contractViolation !== 'identity:departureDate')) wrong.push(`${from} ${at} esperado ${expected ? 200 : 502}, salió ${seen.status}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe('H7.1 · el corpus de compatibilidad lleva horas en UTC con Z que cruzan la medianoche local', () => {
  it.each(['searchFlights.json', 'getFlightStatus.json'])('%s', (file) => {
    const text = readFileSync(join(__dirname, '..', '..', '..', 'contracts', 'mobile', 'corpus', file), 'utf8');
    for (const instant of ['2027-01-11T03:00:00Z', '2027-01-09T23:30:00Z', '2027-01-23T01:30:00.000Z']) expect(text).toContain(instant);
  });
});
