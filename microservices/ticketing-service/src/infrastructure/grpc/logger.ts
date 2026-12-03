import process from 'node:process';
import pino, { Logger as PinoLogger } from 'pino';
import { contractLoggerOptions, loggerOptions } from '@flight-platform/shared';

/** Registrador de producción de Ticketing: redacción de `loggerOptions` más la de pasajeros, y los campos del contrato v2 §6 regla 4 (ADR-F12d1-07). */
export function createLogger(destination?: pino.DestinationStream): PinoLogger {
  return pino({
    ...contractLoggerOptions('ticketing'),
    level: process.env.LOG_LEVEL ?? 'info',
    redact: { paths: [...loggerOptions.redact.paths, 'request.passengers.*.firstName', 'request.passengers.*.lastName', 'request.passengers.*.documentNumber', 'request.passengers.*.contact.email', 'request.passengers.*.contact.phone'], censor: '[REDACTED]' }
  }, destination);
}
