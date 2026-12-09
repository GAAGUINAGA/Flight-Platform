import type { INestApplication } from '@nestjs/common';
import { GatewayClient } from '../src/application/gateway-client';
import { BookingsService } from '../src/application/bookings-service';
import { MobileService } from '../src/application/mobile-service';
import { GatewayNetworkError, type Clock, type GatewayPort, type GatewayRequest, type GatewayResponse, type TokenVerifier, type Viewer } from '../src/application/ports';
import { createApp, type AppDeps } from '../src/infrastructure/app';
import type { BffConfig } from '../src/infrastructure/config';
import { MemoryLogger } from '../src/infrastructure/logger';
import { RateLimiter } from '../src/infrastructure/rate-limiter';
import { NoopTelemetry } from '../src/infrastructure/telemetry/noop-telemetry';

export const baseConfig: BffConfig = {
  production: false, port: 4100, gatewayBaseUrl: 'http://gateway.test', jwtIssuers: [{ iss: 'https://x/auth/v1', aud: 'authenticated', jwksUri: 'https://x/jwks' }],
  gatewayTimeoutMs: 8000, gatewayWriteTimeoutMs: 30000, gatewayColdTimeoutMs: 45000, gatewayColdAfterMs: 600000, operationTimeoutMs: 10000, healthDeepTimeoutMs: 60000,
  rateLimitPublicPerMin: 60, rateLimitAuthPerMin: 90, rateLimitValidatePerMin: 30, maxBodyBytes: 65536,
  minAppVersion: '0.1.0', envName: 'test', checkInOpenHours: 48, checkInCloseMinutes: 60, testPaymentScenarios: false
};

export class FakeClock implements Clock { constructor(public time = Date.parse('2026-12-01T12:00:00Z')) {} now(): number { return this.time; } advance(ms: number): void { this.time += ms; } }

export type Handler = (request: GatewayRequest) => GatewayResponse | 'network-error' | 'timeout';
/** Gateway falso: registra cada petición saliente y responde con el manejador. */
export class FakeGateway implements GatewayPort {
  readonly sent: GatewayRequest[] = [];
  constructor(public handler: Handler = () => ok({})) {}
  async send(request: GatewayRequest): Promise<GatewayResponse> {
    this.sent.push(request);
    const result = this.handler(request);
    if (result === 'network-error') throw new GatewayNetworkError();
    if (result === 'timeout') throw new GatewayNetworkError(true);
    return result;
  }
}
export const ok = (body: unknown, status = 200): GatewayResponse => ({ status, body, retryAfter: null, invalidBody: false });

export const viewer: Viewer = { userId: 'user-123', emailVerified: true, name: 'Ana' };
export const verifier: TokenVerifier = { verify: async (token) => (token === 'good' ? viewer : undefined) };

export interface Harness { app: INestApplication; gateway: FakeGateway; clock: FakeClock; logger: MemoryLogger; client: GatewayClient; deps: AppDeps }
export async function harness(options: { config?: Partial<BffConfig>; handler?: Handler; verifier?: TokenVerifier } = {}): Promise<Harness> {
  const config = { ...baseConfig, ...options.config };
  const clock = new FakeClock(); const gateway = new FakeGateway(options.handler); const logger = new MemoryLogger(); const telemetry = new NoopTelemetry();
  const client = new GatewayClient(gateway, { timeoutMs: config.gatewayTimeoutMs, writeTimeoutMs: config.gatewayWriteTimeoutMs, coldTimeoutMs: config.gatewayColdTimeoutMs, coldAfterMs: config.gatewayColdAfterMs }, clock, telemetry);
  const service = new MobileService(client, { minAppVersion: config.minAppVersion, envName: config.envName, checkIn: { openHours: config.checkInOpenHours, closeMinutes: config.checkInCloseMinutes }, testPaymentScenarios: config.testPaymentScenarios }, clock, config.healthDeepTimeoutMs);
  const deps: AppDeps = { config, service, bookings: new BookingsService(client, clock), gateway: client, verifier: options.verifier ?? verifier, logger, limiter: new RateLimiter(() => clock.now()), telemetry, clock };
  const app = await createApp(deps); await app.init();
  return { app, gateway, clock, logger, client, deps };
}
