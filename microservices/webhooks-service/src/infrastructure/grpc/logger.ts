import process from 'node:process';
import pino, { Logger as PinoLogger } from 'pino';
import { contractLoggerOptions } from '@flight-platform/shared';

/** Registrador de producción de Webhooks: redacción de `loggerOptions` más los campos del contrato v2 §6 regla 4 (ADR-F12d1-07). */
export function createLogger(destination?: pino.DestinationStream): PinoLogger { return pino({ ...contractLoggerOptions('webhooks'), level: process.env.LOG_LEVEL ?? 'info' }, destination); }
