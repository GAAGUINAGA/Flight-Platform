import 'reflect-metadata';
import process from 'node:process';
import { BookingsService } from './application/bookings-service';
import { GatewayClient } from './application/gateway-client';
import { MobileService } from './application/mobile-service';
import { createApp } from './infrastructure/app';
import { loadConfig } from './infrastructure/config';
import { HttpGateway } from './infrastructure/http-gateway';
import { JoseTokenVerifier } from './infrastructure/jose-verifier';
import { JsonLogger } from './infrastructure/logger';
import { RateLimiter } from './infrastructure/rate-limiter';
import { NoopTelemetry } from './infrastructure/telemetry/noop-telemetry';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const clock = { now: (): number => Date.now() };
  const telemetry = new NoopTelemetry();
  const gateway = new GatewayClient(new HttpGateway(config.gatewayBaseUrl), { timeoutMs: config.gatewayTimeoutMs, writeTimeoutMs: config.gatewayWriteTimeoutMs, coldTimeoutMs: config.gatewayColdTimeoutMs, coldAfterMs: config.gatewayColdAfterMs }, clock, telemetry);
  const service = new MobileService(gateway, { minAppVersion: config.minAppVersion, envName: config.envName, checkIn: { openHours: config.checkInOpenHours, closeMinutes: config.checkInCloseMinutes }, testPaymentScenarios: config.testPaymentScenarios }, clock, config.healthDeepTimeoutMs);
  const app = await createApp({ config, service, bookings: new BookingsService(gateway, clock), gateway, verifier: new JoseTokenVerifier(config.jwtIssuers), logger: new JsonLogger(), limiter: new RateLimiter(), telemetry, clock });
  await app.listen(config.port, '0.0.0.0');
}
bootstrap().catch((error: unknown) => { process.stderr.write(`mobile-bff: no pudo arrancar: ${error instanceof Error ? error.message : 'error'}\n`); process.exit(1); });
