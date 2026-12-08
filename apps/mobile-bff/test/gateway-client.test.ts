/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ALLOWED_GATEWAY_ROUTES, GatewayClient } from '../src/application/gateway-client';
import type { RequestContext } from '../src/application/ports';
import { PublicError } from '../src/domain/errors';
import { NoopTelemetry } from '../src/infrastructure/telemetry/noop-telemetry';
import { FakeClock, FakeGateway, ok } from './helpers';

const policy = { timeoutMs: 8000, coldTimeoutMs: 45000, coldAfterMs: 600000 };
const ctx = (extra: Partial<RequestContext> = {}): RequestContext => ({ correlationId: 'corr-1', requestId: 'req-1', gatewayCalls: 0, ...extra });
const make = (handler?: ConstructorParameters<typeof FakeGateway>[0]) => { const clock = new FakeClock(); const gateway = new FakeGateway(handler); return { clock, gateway, client: new GatewayClient(gateway, policy, clock, new NoopTelemetry()) }; };
const search = { method: 'POST' as const, path: '/api/v2/vuelos/search', body: {} };
const caught = async (promise: Promise<unknown>): Promise<PublicError> => { try { await promise; } catch (error) { return error as PublicError; } throw new Error('no falló'); };

describe('plazo propio de las escrituras (E08–E11)', () => {
  const withWrite = { ...policy, writeTimeoutMs: 30000 };
  const build = () => { const clock = new FakeClock(); const gateway = new FakeGateway(); const client = new GatewayClient(gateway, withWrite, clock, new NoopTelemetry()); return { client, gateway }; };
  it('una escritura espera hasta 30 s tras despertar; una lectura activa sigue con 8 s', async () => {
    const { client, gateway } = build();
    await client.read(ctx(), search); // el Gateway ya respondió: activo
    await client.read(ctx(), search);
    await client.effect(ctx(), search);
    expect(gateway.sent.map((r) => r.timeoutMs)).toEqual([45000, 8000, 30000]);
  });
  it('sin plazo de escritura configurado usa el de las lecturas', async () => {
    const { client, gateway } = make();
    await client.read(ctx(), search); await client.effect(ctx(), search);
    expect(gateway.sent[1].timeoutMs).toBe(8000);
  });
});

describe('arranques en frío (§2.8)', () => {
  it('la instancia recién arrancada trata al Gateway como posiblemente frío y espera hasta 45 s', async () => {
    const { client, gateway } = make();
    expect(client.possiblyCold()).toBe(true);
    await client.read(ctx(), search);
    expect(gateway.sent[0].timeoutMs).toBe(45000);
  });
  it('tras un éxito reciente usa el plazo normal de 8 s; pasados 10 min vuelve a ser frío', async () => {
    const { client, gateway, clock } = make();
    await client.read(ctx(), search); await client.read(ctx(), search);
    expect(gateway.sent[1].timeoutMs).toBe(8000);
    clock.advance(600_001);
    expect(client.possiblyCold()).toBe(true);
    await client.read(ctx(), search);
    expect(gateway.sent[2].timeoutMs).toBe(45000);
  });
  it('lectura con el Gateway frío que no responde: 503 GATEWAY_UNAVAILABLE con warming y retryAfter 5', async () => {
    const { client } = make(() => 'network-error');
    const error = await caught(client.read(ctx(), search));
    expect(error).toMatchObject({ code: 'GATEWAY_UNAVAILABLE', category: 'UNAVAILABLE', httpStatus: 503, warming: true, retryAfterSeconds: 5, retryable: true });
  });
  it('lectura con el Gateway tibio que falla: sin warming', async () => {
    const { client, gateway } = make();
    await client.read(ctx(), search);
    gateway.handler = () => 'network-error';
    expect(await caught(client.read(ctx(), search))).toMatchObject({ code: 'GATEWAY_UNAVAILABLE', warming: false });
  });
  it('un 503 de Render al despertar (sin JSON) con el Gateway frío es «despertando», no un error', async () => {
    const { client } = make(() => ({ status: 503, body: undefined, retryAfter: null, invalidBody: true }));
    expect(await caught(client.read(ctx(), search))).toMatchObject({ warming: true, code: 'GATEWAY_UNAVAILABLE' });
  });
  it('una escritura con el Gateway frío despierta primero (GET /health) y solo entonces envía la operación', async () => {
    const { client, gateway } = make();
    await client.effect(ctx(), search);
    expect(gateway.sent.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /api/v2/vuelos/health', 'POST /api/v2/vuelos/search']);
    expect(gateway.sent[0].timeoutMs).toBe(45000);
    expect(gateway.sent[1].timeoutMs).toBe(8000);
  });
  it('una escritura con el Gateway tibio no despierta', async () => {
    const { client, gateway } = make();
    await client.read(ctx(), search); gateway.sent.length = 0;
    await client.effect(ctx(), search);
    expect(gateway.sent.map((r) => r.path)).toEqual(['/api/v2/vuelos/search']);
  });
  it('si el despertar falla, la escritura NO se envía y responde warming', async () => {
    const { client, gateway } = make(() => 'network-error');
    expect(await caught(client.effect(ctx(), search))).toMatchObject({ code: 'GATEWAY_UNAVAILABLE', warming: true });
    expect(gateway.sent.every((r) => r.path.endsWith('/health'))).toBe(true);
    expect(gateway.sent).toHaveLength(1);
  });
  it('el /health con 503 y cuerpo JSON (un nodo DOWN) prueba que el Gateway está despierto', async () => {
    const { client, gateway } = make((r) => (r.path.endsWith('/health') ? ok({ status: 'DOWN' }, 503) : ok({})));
    await client.effect(ctx(), search);
    expect(gateway.sent).toHaveLength(2);
  });
  it('el BFF no reintenta: una lectura fallida sale una sola vez', async () => {
    const { client, gateway } = make(() => 'network-error');
    await caught(client.read(ctx(), search));
    expect(gateway.sent).toHaveLength(1);
  });
  it('deepHealth: UP si responde, WARMING si no, y nunca lanza', async () => {
    const up = make(); expect(await up.client.deepHealth(ctx(), 60000)).toBe('UP');
    const down = make(() => 'network-error'); expect(await down.client.deepHealth(ctx(), 60000)).toBe('WARMING');
    expect(up.gateway.sent[0].timeoutMs).toBe(60000);
  });
});

describe('cabeceras hacia el Gateway (lista blanca) y traza (F12d)', () => {
  it('reenvía correlación, solicitud nueva, huella y Authorization solo si la ruta es autenticada', async () => {
    const { client, gateway } = make();
    await client.read(ctx({ token: 'jwt', fingerprint: 'fp-12345678' }), { ...search, auth: true });
    expect(gateway.sent[0].headers).toMatchObject({ 'X-Correlation-Id': 'corr-1', Authorization: 'Bearer jwt', 'X-Device-Fingerprint': 'fp-12345678' });
    expect(gateway.sent[0].headers['X-Request-Id']).toMatch(/^[0-9a-f-]{36}$/);
    await client.read(ctx({ token: 'jwt' }), search);
    expect(gateway.sent[1].headers.Authorization).toBeUndefined();
  });
  it('propaga traceparent válido (y tracestate con él); nunca inventa uno ni reenvía uno malformado', async () => {
    const { client, gateway } = make();
    const valid = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
    await client.read(ctx({ traceparent: valid, tracestate: 'a=b' }), search);
    await client.read(ctx({ traceparent: 'basura', tracestate: 'a=b' }), search);
    await client.read(ctx(), search);
    expect(gateway.sent[0].headers).toMatchObject({ traceparent: valid, tracestate: 'a=b' });
    expect(gateway.sent[1].headers.traceparent).toBeUndefined(); expect(gateway.sent[1].headers.tracestate).toBeUndefined();
    expect(gateway.sent[2].headers.traceparent).toBeUndefined();
  });
  it('nunca reenvía X-User-Id, paymentChannel, provider ni salesChannel', async () => {
    const { client, gateway } = make();
    await client.read(ctx(), search);
    const names = Object.keys(gateway.sent[0].headers).map((name) => name.toLowerCase());
    for (const banned of ['x-user-id', 'paymentchannel', 'provider', 'saleschannel']) expect(names).not.toContain(banned);
  });
});

describe('rutas permitidas (sin reenvío comodín, sin rutas de administración)', () => {
  it('rechaza cualquier ruta fuera de la lista cerrada antes de salir', async () => {
    const { client, gateway } = make();
    for (const path of ['/api/admin/v1/flights', '/api/v2/vuelos/operaciones/vuelos', '/api/v2/vuelos/promociones/x', '/api/v1/vuelos/search', '/api/v2/vuelos/events', '/api/v2/vuelos/search/../../admin']) {
      await expect(client.read(ctx(), { method: 'GET', path })).rejects.toThrow('Ruta del Gateway no permitida');
    }
    expect(gateway.sent).toHaveLength(0);
  });
  it('la lista cerrada no contiene nada de administración, operaciones ni promociones', () => {
    for (const route of ALLOWED_GATEWAY_ROUTES) expect(route.pattern.source).not.toMatch(/admin|operaciones|promociones|events|webhook/i);
  });
  it('el código fuente del BFF no menciona rutas de administración (prueba de contrato)', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const p = join(dir, name); return statSync(p).isDirectory() ? (name === 'vendor' ? [] : walk(p)) : [p]; });
    for (const file of walk(join(__dirname, '..', 'src'))) {
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect({ file, hit: /\/api\/admin|\/operaciones|\/promociones/.test(text) }).toEqual({ file, hit: false });
    }
  });
});
