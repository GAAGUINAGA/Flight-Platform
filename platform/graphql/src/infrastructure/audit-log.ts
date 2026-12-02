import process from 'node:process';
import pino from 'pino';
import { contractLoggerOptions } from '@flight-platform/shared';

/**
 * Registro por lista BLANCA de campos (diseño §7): operationName, correlationId, requestId, role, estado/categoría, latencia y código de error.
 * El tipo no admite nada más: nunca `variables`, el texto de la consulta, `Authorization` ni campos personales (documento, correo, teléfono, nombres, referencia de pago).
 */
export interface LogEntry {
  operationName?: string; correlationId: string; requestId: string; role?: string;
  status: 'ok' | 'error' | 'rejected'; category?: string; code?: string; httpStatus?: number; latencyMs: number; gatewayCalls?: number;
  /** Código HTTP de la respuesta de esta petición (contrato v2 §6 regla 4: `status`). */
  responseStatus: number;
  /** `<tipo>:<campo raíz>` del documento (por ejemplo `query:flights`); da nombre a `operation` cuando la operación no lo tiene. */
  rootOperation?: string;
}
export interface AuditLog { record(entry: LogEntry): void }

const WHITELIST: Array<keyof LogEntry> = ['operationName', 'correlationId', 'requestId', 'role', 'category', 'code', 'httpStatus', 'latencyMs', 'gatewayCalls'];
export class PinoAuditLog implements AuditLog {
  constructor(private readonly logger: pino.Logger = createAuditLogger()) {}
  record(entry: LogEntry): void {
    const safe: Record<string, unknown> = {}; for (const field of WHITELIST) if (entry[field] !== undefined) safe[field] = entry[field];
    // Contrato v2 §6 regla 4 (ADR-F12d1-07): `status` es el código HTTP de la respuesta y `operation` nunca va vacío. El estado propio del registro
    // ('ok' | 'error' | 'rejected'), que antes se llamaba `status`, se conserva con el nombre `outcome`.
    safe.outcome = entry.status;
    safe.status = entry.responseStatus;
    safe.operation = entry.operationName ?? entry.rootOperation ?? 'unknown';
    this.logger.info(safe, 'graphql');
  }
}
/** Registrador de producción de GraphQL: redacción de `loggerOptions` y campos del contrato; sin `pid` ni `hostname`, como antes. */
export function createAuditLogger(destination?: pino.DestinationStream): pino.Logger {
  return pino({ ...contractLoggerOptions('graphql'), level: process.env.LOG_LEVEL ?? 'info', base: null }, destination);
}
export const silentLog: AuditLog = { record: () => undefined };
