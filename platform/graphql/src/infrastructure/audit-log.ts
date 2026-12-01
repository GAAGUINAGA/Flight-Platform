import process from 'node:process';
import pino from 'pino';
import { loggerOptions } from '@flight-platform/shared';

/**
 * Registro por lista BLANCA de campos (diseño §7): operationName, correlationId, requestId, role, estado/categoría, latencia y código de error.
 * El tipo no admite nada más: nunca `variables`, el texto de la consulta, `Authorization` ni campos personales (documento, correo, teléfono, nombres, referencia de pago).
 */
export interface LogEntry {
  operationName?: string; correlationId: string; requestId: string; role?: string;
  status: 'ok' | 'error' | 'rejected'; category?: string; code?: string; httpStatus?: number; latencyMs: number; gatewayCalls?: number;
}
export interface AuditLog { record(entry: LogEntry): void }

const WHITELIST: Array<keyof LogEntry> = ['operationName', 'correlationId', 'requestId', 'role', 'status', 'category', 'code', 'httpStatus', 'latencyMs', 'gatewayCalls'];
export class PinoAuditLog implements AuditLog {
  constructor(private readonly logger: pino.Logger = pino({ ...loggerOptions, level: process.env.LOG_LEVEL ?? 'info', base: { service: 'graphql' } })) {}
  record(entry: LogEntry): void {
    const safe: Record<string, unknown> = {}; for (const field of WHITELIST) if (entry[field] !== undefined) safe[field] = entry[field];
    if (entry.operationName !== undefined) safe.operation = entry.operationName; // contrato v2 §6 regla 4 (audit-60 H3)
    this.logger.info(safe, 'graphql');
  }
}
export const silentLog: AuditLog = { record: () => undefined };
