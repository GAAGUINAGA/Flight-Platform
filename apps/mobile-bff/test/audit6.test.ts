/* global __dirname, fetch, URL, RequestInit */
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { GatewayClient } from '../src/application/gateway-client';
import { BookingsService } from '../src/application/bookings-service';
import { MobileService } from '../src/application/mobile-service';
import { createApp, guardOutput } from '../src/infrastructure/app';
import { contractValidator } from '../src/infrastructure/contract-validator';
import { HttpGateway } from '../src/infrastructure/http-gateway';
import { MemoryLogger } from '../src/infrastructure/logger';
import { RateLimiter } from '../src/infrastructure/rate-limiter';
import { NoopTelemetry } from '../src/infrastructure/telemetry/noop-telemetry';
import { baseConfig, FakeClock, verifier } from './helpers';

/**
 * Los cinco casos de la auditoría MOVIL #6 (H6.1–H6.5) más la observación de validación de salida, con el adaptador REAL (`HttpGateway`) contra un servidor `node:http`.
 * El Gateway falso devuelve el cuerpo que cada caso necesita; se comprueba estado, código y la línea de registro (sin valores).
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
  const app = await createApp({ config, service, bookings: new BookingsService(client, clock), gateway: client, verifier, logger, limiter: new RateLimiter(() => clock.now()), telemetry, clock }); await app.init();
  try { const res = await call(request(app.getHttpServer())); return { status: res.status, body: res.body as Record<string, unknown>, header: res.header as Record<string, string>, log: logger.entries[0] }; } finally { await app.close(); }
}
// Con el Gateway "tibio" (la instancia nueva ya cuenta como fría: los 502 de cuerpo son 502 en ambos modos), basta una petición.
const searchCall = (http: ReturnType<typeof request>): request.Test => http.post('/mobile/v1/flights/search').set('X-Device-Fingerprint', 'device-fingerprint-0001').send(searchBody);
const statusCall = (http: ReturnType<typeof request>): request.Test => http.get('/mobile/v1/flights/GA101/status?date=2027-01-10');
const bad = (seen: { status: number; body: Record<string, unknown> }): { status: number; code: string | undefined } => ({ status: seen.status, code: (seen.body.error as { code?: string } | undefined)?.code });
const BAD = { status: 502, code: 'BAD_GATEWAY' };

describe('H6.1 · baggageAllowance cerrado y tipado (E03)', () => {
  it('un campo extra paymentReference dentro de baggageAllowance NO sale hacia la app (lista blanca por objeto, como en el resto)', async () => {
    const seen = await run(searchCall, withPricing({ baggageAllowance: { ...pricing.baggageAllowance, paymentReference: 'PAY-123' } }));
    expect(seen.status).toBe(200); expect(JSON.stringify(seen.body)).not.toContain('PAY-123'); expect(JSON.stringify(seen.body)).not.toContain('paymentReference'); expect(seen.log.contractViolation).toBeUndefined();
  });
  it('un baggageAllowance que NO es un objeto → 502 (nunca se «arregla» a {})', async () => {
    for (const value of ['abc', 7, null, [1], true]) expect(bad(await run(searchCall, withPricing({ baggageAllowance: value })))).toEqual(BAD);
  });
  it.each([['carryOnIncluded: "abc"', { carryOnIncluded: 'abc' }], ['carryOnIncluded decimal', { carryOnIncluded: 1.5 }], ['carryOnIncluded negativo', { carryOnIncluded: -1 }], ['checkedBaggageIncluded enorme', { checkedBaggageIncluded: 2147483648 }], ['personalItemIncluded: "yes"', { personalItemIncluded: 'yes' }], ['personalItemIncluded: 1', { personalItemIncluded: 1 }]])('%s → 502', async (_n, changes) => {
    expect(bad(await run(searchCall, withPricing({ baggageAllowance: { ...pricing.baggageAllowance, ...changes } })))).toEqual(BAD);
  });
  it('un campo extra en cualquier objeto anidado (precio, tarifa, aerolínea, extremo del tramo, tramo, itinerario, oferta) se descarta: nunca sale', async () => {
    for (const body of [withPricing({ fareRules: { isRefundable: false, isChangeable: true, x: 1 } }), withPricing({ extraCheckedBaggagePrice: { currency: 'USD', total: '1.00', x: 1 } }), search({ airline: { code: 'GA', x: 1 } }), withSegment({ departure: { ...segment.departure, x: 1 } }),
      withPricing({ pricePerPassengerType: [{ passengerType: 'ADULT', price: { currency: 'USD', total: '1.00' }, x: 1 }] }), withSegment({ x: 1 }), search({ itineraries: [{ ...itinerary, x: 1 }] }), search({ x: 1 })]) {
      const seen = await run(searchCall, body); expect(seen.status).toBe(200); expect(JSON.stringify(seen.body)).not.toMatch(/"x":/);
    }
  });
});

describe('H6.2 · fechas que .NET puede leer (E05 y E03)', () => {
  it.each([['t minúscula', '2027-01-10t10:00:00-05:00'], ['z minúscula', '2027-01-10T10:00:00z'], ['sin desfase', '2027-01-10T10:00:00'], ['desfase fuera de ±14 h', '2027-01-10T10:00:00+23:00'], ['hora 24', '2027-01-10T24:00:00Z'], ['segundo intercalar', '2016-12-31T23:59:60Z'],
    ['año fuera de 2000–2099', '9999-12-31T23:59:59-05:00'], ['más de 7 decimales', '2027-01-10T10:00:00.12345678Z'], ['espacio en vez de T', '2027-01-10 10:00:00Z'], ['día inexistente', '2027-02-31T10:00:00Z'], ['desfase sin dos puntos', '2027-01-10T10:00:00-0500']])('scheduledAt con %s → 502', async (_n, value) => {
    const seen = await run(statusCall, withStatus({ departure: { iataCode: 'UIO', scheduledAt: value } })); expect(bad(seen)).toEqual(BAD); expect(seen.log.contractViolation).toMatch(/scheduledAt/);
  });
  it('la misma regla en la hora de un tramo (E03) y en estimatedAt/actualAt/updatedAt (E05)', async () => {
    expect(bad(await run(searchCall, withSegment({ departure: { iataCode: 'UIO', at: '2027-01-10t10:00:00-05:00' } })))).toEqual(BAD);
    for (const field of ['estimatedAt', 'actualAt']) expect(bad(await run(statusCall, withStatus({ departure: { iataCode: 'UIO', scheduledAt: '2027-01-10T10:00:00-05:00', [field]: '2027-01-10t10:30:00-05:00' } })))).toEqual(BAD);
    expect(bad(await run(statusCall, withStatus({ updatedAt: '2027-01-10t08:00:00Z' })))).toEqual(BAD);
  });
  it.each(['2027-01-10T10:00:00-05:00', '2027-01-10T10:00:00Z', '2027-01-11T10:00:00.1234567+14:00', '2027-01-10T23:59:00-05:00'])('un instante válido, con fecha local de Ecuador el 10 (%s), sí pasa', async (value) => {
    expect((await run(statusCall, withStatus({ departure: { iataCode: 'UIO', scheduledAt: value } }))).status).toBe(200); // H7.1: la fecha local de UIO de todos estos instantes es el 2027-01-10
  });
});

describe('H6.3 · identidad de la respuesta', () => {
  it('E05: pedir GA101 el 2027-01-10 y recibir GA999 el 2027-01-11 → 502, registro sin valores', async () => {
    const seen = await run(statusCall, withStatus({ flightNumber: 'GA999', date: '2027-01-11', departure: { iataCode: 'UIO', scheduledAt: '2027-01-11T10:00:00-05:00' } }));
    expect(bad(seen)).toEqual(BAD); expect(seen.log.contractViolation).toBe('identity:flightNumber'); expect(JSON.stringify(seen.log)).not.toMatch(/GA999|2027-01-11/);
  });
  it('E05: el mismo vuelo pero otra fecha, o la hora de salida (en la zona del origen) en otro día → 502', async () => {
    expect((await run(statusCall, withStatus({ date: '2027-01-11' }))).log.contractViolation).toBe('identity:date');
    expect((await run(statusCall, withStatus({ departure: { iataCode: 'UIO', scheduledAt: '2027-01-11T01:00:00-05:00' } }))).log.contractViolation).toBe('identity:scheduledAt');
  });
  it('E05: la respuesta correcta sigue siendo 200', async () => { expect((await run(statusCall, statusGood)).status).toBe(200); });
  it.each([['origen distinto', withSegment({ departure: { ...segment.departure, iataCode: 'CUE' } }), 'identity:origin'], ['destino distinto', withSegment({ arrival: { ...segment.arrival, iataCode: 'LIM' } }), 'identity:destination'],
    ['otra fecha de salida', withSegment({ departure: { ...segment.departure, at: '2027-01-11T10:00:00-05:00' } }), 'identity:departureDate'],
    ['dos itinerarios para una búsqueda de uno', search({ itineraries: [itinerary, itinerary] }), 'identity:itineraries']])('E03: %s → 502 (%s)', async (_n, body, rule) => {
    const seen = await run(searchCall, body); expect(bad(seen)).toEqual(BAD); expect(seen.log.contractViolation).toBe(rule);
  });
  it('E03: una oferta buena entre una de otra ruta también es 502 (nunca una lista mezclada)', async () => {
    expect(bad(await run(searchCall, { totalOffers: 2, offers: [offer, { ...offer, offerId: 'o2', itineraries: [{ ...itinerary, segments: [{ ...segment, arrival: { ...segment.arrival, iataCode: 'LIM' } }] }] }] }))).toEqual(BAD);
  });
  it('E03: la respuesta correcta (varios tramos y búsqueda de ida y vuelta) sigue siendo 200', async () => {
    expect((await run(searchCall, search())).status).toBe(200);
    const two = { ...itinerary, segments: [segment, { ...segment, segmentId: 's2', departure: { iataCode: 'GYE', at: '2027-01-10T12:00:00-05:00' }, arrival: { iataCode: 'CUE', at: '2027-01-10T13:00:00-05:00' } }] };
    const body = { itineraries: [{ origin: 'UIO', destination: 'CUE', departureDate: '2027-01-10' }, { origin: 'CUE', destination: 'UIO', departureDate: '2027-01-15' }], passengers: { adults: 1 } };
    const back = { ...itinerary, itineraryId: 'i2', segments: [{ ...segment, segmentId: 's3', departure: { iataCode: 'CUE', at: '2027-01-15T09:00:00-05:00' }, arrival: { iataCode: 'UIO', at: '2027-01-15T10:00:00-05:00' } }] };
    expect((await run((http) => http.post('/mobile/v1/flights/search').set('X-Device-Fingerprint', 'device-fingerprint-0001').send(body), search({ itineraries: [two, back] }))).status).toBe(200);
  });
});

describe('H6.4 · importes y monedas decimales (E03)', () => {
  it.each(['abc', '', '1e3', '-5', '12,50', '1.23456', '.5', '5.', '0x10', ' 1.00', '1.00 ', '1'.repeat(13), 'NaN', '１２３'])('grandTotal.total %j → 502', async (value) => {
    expect(bad(await run(searchCall, search({ grandTotal: { currency: 'USD', total: value } })))).toEqual(BAD);
  });
  it.each(['usd', 'US', 'USDD', '', 'U$D', '123'])('currency %j → 502', async (value) => { expect(bad(await run(searchCall, search({ grandTotal: { currency: value, total: '1.00' } })))).toEqual(BAD); });
  it('el mismo patrón en extraCheckedBaggagePrice y en pricePerPassengerType', async () => {
    expect(bad(await run(searchCall, withPricing({ extraCheckedBaggagePrice: { currency: 'USD', total: 'abc' } })))).toEqual(BAD);
    expect(bad(await run(searchCall, withPricing({ pricePerPassengerType: [{ passengerType: 'ADULT', price: { currency: 'USD', total: 'abc' } }] })))).toEqual(BAD);
  });
  it.each(['0', '0.00', '120.5', '999999999999.9999', '1.0000'])('importe válido %s sí pasa', async (value) => { expect((await run(searchCall, search({ grandTotal: { currency: 'USD', total: value } }))).status).toBe(200); });
});

describe('H6.5 · Retry-After inválido → null, nunca el tope', () => {
  it.each([['Mon, 42', null], ['Tue, 07 Dec 2026 12:00:00 GMT', null], ['abc', null], ['-5', null], ['7.9', null], ['2147483648', 3600], ['30', 30], ['Mon, 07 Dec 2020 12:00:00 GMT', 1]])('429 con Retry-After %j → retryAfterSeconds %j', async (value, expected) => {
    const seen = await run(searchCall, { code: 'RATE_LIMIT_EXCEEDED' }, 429, { 'Retry-After': value as string });
    expect({ status: seen.status, retry: (seen.body.error as { retryAfterSeconds: number | null }).retryAfterSeconds }).toEqual({ status: 429, retry: expected });
  });
});

describe('Observación de audit-6 · ninguna respuesta sale sin validar', () => {
  it('el 400 de JSON mal formado pasa por el validador de errores', async () => {
    const spy = jest.spyOn(contractValidator, 'checkSchema');
    const seen = await run((http) => http.post('/mobile/v1/flights/search').set('Content-Type', 'application/json').set('X-Device-Fingerprint', 'device-fingerprint-0001').send('{"itineraries":'), {});
    expect(seen.status).toBe(400); expect(spy).toHaveBeenCalledWith('ErrorEnvelope', expect.objectContaining({ error: expect.objectContaining({ code: 'MALFORMED_REQUEST' }) })); spy.mockRestore();
  });
  it('el 502 de reemplazo también se valida, y si el error original viola el contrato se sustituye (sin Retry-After)', async () => {
    const spy = jest.spyOn(contractValidator, 'checkSchema');
    const seen = await run(searchCall, search({ grandTotal: { currency: 'USD', total: 'abc' } }));
    expect(bad(seen)).toEqual(BAD); expect(seen.header['retry-after']).toBeUndefined(); expect(spy).toHaveBeenCalledWith('ErrorEnvelope', expect.objectContaining({ error: expect.objectContaining({ code: 'BAD_GATEWAY' }) })); spy.mockRestore();
  });
  it('un error con campos fuera del contrato (nombre de campo de 5000 caracteres desde el Gateway) se recorta y sigue siendo 422', async () => {
    const seen = await run(searchCall, { code: 'VALIDATION_ERROR', invalidParams: [{ name: `input.passengers.0.${'x'.repeat(5000)}`, reason: 'INVALID_FORMAT' }] }, 422);
    expect(seen.status).toBe(422);
  });
  it('guardOutput: un res.json con un cuerpo que no pasó por el validador se sustituye por el 502 y se registra', () => {
    const sent: Array<{ status: number | undefined; body: unknown }> = []; const locals: Record<string, unknown> = { correlationId: 'c-1' }; let status: number | undefined;
    const res = { locals, json: (body: unknown) => { sent.push({ status, body }); return res; }, status: (value: number) => { status = value; return res; }, removeHeader: () => undefined };
    guardOutput(res as never); res.json({ secreto: 'sin validar' });
    expect(sent).toHaveLength(1); expect(sent[0].status).toBe(502); expect(JSON.stringify(sent[0].body)).not.toContain('secreto'); expect(locals.contractViolation).toBe('unvalidated-output');
  });
  it('el código de src no tiene otra salida de respuestas que reply/send (res.json) ni res.send/end/write/sendFile/redirect fuera de app.ts', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])).filter((file) => file.endsWith('.ts'));
    const offenders = files(join(__dirname, '..', 'src')).filter((file) => /\bres\.(send|write|sendFile|redirect|download|jsonp)\(/.test(readFileSync(file, 'utf8')) || (/\bres\.[a-z]+\([^)]*\)\.end\(|\bres\.end\(/.test(readFileSync(file, 'utf8')) && !file.endsWith('app.ts')));
    expect(offenders).toEqual([]);
    const app = readFileSync(join(__dirname, '..', 'src', 'infrastructure', 'app.ts'), 'utf8');
    expect((app.match(/\.json\(/g) ?? []).length).toBe(2); // emit() y la guardia: nada más llama a json()
    expect((app.match(/res\.status\(status\)\.end\(\)/g) ?? []).length).toBe(1); // el único cuerpo vacío: el caso que no puede ocurrir
  });
});
