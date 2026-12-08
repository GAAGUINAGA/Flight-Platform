import { LoggerModule } from 'nestjs-pino';
import { contractLogFields, traceLogFields } from './telemetry/log-fields';

export const REDACTED_LOG_PATHS = [
  'documentNumber', 'email', 'phone', 'firstName', 'lastName', 'authorization', 'secret', 'paymentReference', 'ownerId', 'internalApiKey',
  '*.documentNumber', '*.email', '*.phone', '*.firstName', '*.lastName', '*.authorization', '*.secret', '*.paymentReference', '*.ownerId', '*.internalApiKey', 'sensitive.ownerId', 'sensitive.internalApiKey',
  'req.headers.authorization', 'req.headers.cookie', 'req.body',
  'req.headers["x-webhook-signature"]', 'req.headers["x-api-key"]', 'req.headers["x-user-id"]', 'req.headers["x-device-fingerprint"]',
  '*.headers["x-webhook-signature"]', '*.headers["x-api-key"]', '*.headers["x-user-id"]', '*.headers["x-device-fingerprint"]',
  // F12d2 (T8, audit-64): la IP del cliente es dato personal. Cabeceras de IP del proxy y la dirección remota del socket; no se quita ninguna redacción anterior.
  'req.headers["x-forwarded-for"]', 'req.headers["x-real-ip"]', 'req.headers["true-client-ip"]', 'req.headers["cf-connecting-ip"]', 'req.headers.forwarded', 'req.remoteAddress',
  '*.headers["x-forwarded-for"]', '*.headers["x-real-ip"]', '*.headers["true-client-ip"]', '*.headers["cf-connecting-ip"]', '*.headers.forwarded', '*.remoteAddress'
];

// F12d-1 (T7): se agregan campos de traza y del contrato v2 §6 regla 4; no se quita ninguno de los actuales ni cambia la redacción.
export const loggerOptions = {
  redact: { paths: REDACTED_LOG_PATHS, censor: '[REDACTED]' },
  mixin: () => traceLogFields(),
  formatters: { log: (entry: Record<string, unknown>) => ({ ...entry, ...contractLogFields(entry) }) }
};

export function createLoggerModule() {
  return LoggerModule.forRoot({ pinoHttp: loggerOptions });
}
