import process from 'node:process';
import { URL } from 'node:url';

export interface JwtIssuer { iss: string; aud: string; jwksUri?: string; publicKeyFile?: string }
export interface BffConfig {
  production: boolean; port: number; gatewayBaseUrl: string; jwtIssuers: JwtIssuer[];
  gatewayTimeoutMs: number; gatewayWriteTimeoutMs: number; gatewayColdTimeoutMs: number; gatewayColdAfterMs: number; operationTimeoutMs: number; healthDeepTimeoutMs: number;
  rateLimitPublicPerMin: number; rateLimitAuthPerMin: number; rateLimitValidatePerMin: number; maxBodyBytes: number;
  minAppVersion: string; envName: string; checkInOpenHours: number; checkInCloseMinutes: number;
  /** Escenarios de pago de prueba (denegado, pendiente): solo fuera de producción; en producción el servicio no arranca si es `true`. */ testPaymentScenarios: boolean;
}

const positive = (raw: string | undefined, fallback: number, name: string): number => {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw); if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
};

/** Configuración desde variables de entorno. Falla al arrancar con valores inseguros en producción (sin valores por omisión que abran el servicio). No hay secretos: solo URLs públicas. */
export function loadConfig(env: Record<string, string | undefined> = process.env): BffConfig {
  const production = env.NODE_ENV === 'production';
  const gatewayBaseUrl = (env.GATEWAY_BASE_URL ?? '').trim().replace(/\/+$/, '');
  if (!gatewayBaseUrl) throw new Error('GATEWAY_BASE_URL is required');
  let gatewayUrl: URL; try { gatewayUrl = new URL(gatewayBaseUrl); } catch { throw new Error('GATEWAY_BASE_URL must be a valid URL'); }
  if (production && gatewayUrl.protocol !== 'https:') throw new Error('GATEWAY_BASE_URL must use https in production');
  let jwtIssuers: JwtIssuer[] = [];
  try { jwtIssuers = JSON.parse(env.JWT_ISSUERS ?? '[]') as JwtIssuer[]; } catch { throw new Error('JWT_ISSUERS must be valid JSON'); }
  if (!Array.isArray(jwtIssuers) || jwtIssuers.length === 0 || jwtIssuers.some((issuer) => !issuer || typeof issuer.iss !== 'string' || typeof issuer.aud !== 'string' || (!issuer.jwksUri && !issuer.publicKeyFile))) throw new Error('JWT_ISSUERS must list issuers with iss, aud and jwksUri or publicKeyFile');
  if (production && jwtIssuers.some((issuer) => !issuer.jwksUri)) throw new Error('JWT_ISSUERS must use jwksUri in production');
  if (production && env.TEST_PAYMENT_SCENARIOS === 'true') throw new Error('TEST_PAYMENT_SCENARIOS cannot be enabled in production');
  return {
    production, port: positive(env.PORT, 8080, 'PORT'), gatewayBaseUrl, jwtIssuers,
    gatewayTimeoutMs: positive(env.GATEWAY_TIMEOUT_MS, 8_000, 'GATEWAY_TIMEOUT_MS'), gatewayWriteTimeoutMs: positive(env.GATEWAY_WRITE_TIMEOUT_MS, 30_000, 'GATEWAY_WRITE_TIMEOUT_MS'), gatewayColdTimeoutMs: positive(env.GATEWAY_COLD_TIMEOUT_MS, 45_000, 'GATEWAY_COLD_TIMEOUT_MS'),
    gatewayColdAfterMs: positive(env.GATEWAY_COLD_AFTER_MS, 600_000, 'GATEWAY_COLD_AFTER_MS'), operationTimeoutMs: positive(env.OPERATION_TIMEOUT_MS, 10_000, 'OPERATION_TIMEOUT_MS'),
    healthDeepTimeoutMs: positive(env.HEALTH_DEEP_TIMEOUT_MS, 60_000, 'HEALTH_DEEP_TIMEOUT_MS'),
    rateLimitPublicPerMin: positive(env.RATE_LIMIT_PUBLIC_PER_MIN, 60, 'RATE_LIMIT_PUBLIC_PER_MIN'), rateLimitAuthPerMin: positive(env.RATE_LIMIT_AUTH_PER_MIN, 90, 'RATE_LIMIT_AUTH_PER_MIN'),
    rateLimitValidatePerMin: positive(env.RATE_LIMIT_VALIDATE_PER_MIN, 30, 'RATE_LIMIT_VALIDATE_PER_MIN'), maxBodyBytes: positive(env.MAX_BODY_BYTES, 65_536, 'MAX_BODY_BYTES'),
    minAppVersion: env.MIN_APP_VERSION?.trim() || '0.1.0', envName: env.ENV_NAME?.trim() || (production ? 'production' : 'local'),
    checkInOpenHours: positive(env.CHECKIN_OPEN_HOURS, 48, 'CHECKIN_OPEN_HOURS'), checkInCloseMinutes: positive(env.CHECKIN_CLOSE_MINUTES, 60, 'CHECKIN_CLOSE_MINUTES'),
    testPaymentScenarios: env.TEST_PAYMENT_SCENARIOS === 'true'
  };
}
