import { randomUUID } from 'node:crypto';
import { loggerOptions } from './logger';
import { contractLogFields } from './telemetry/log-fields';

// Contrato v2 §6 regla 4 (F12d1, audit-61 H1/H2; ADR-F12d1-07): una sola definición de los 7 campos de cada registro de operación.
// Son campos ADITIVOS en el nivel superior de la línea: no quitan ni renombran los actuales y no cambian la redacción.
export const CONTRACT_LOG_FIELDS = ['service', 'operation', 'status', 'latency_ms', 'correlation_id', 'request_id', 'timestamp'] as const;

/** `service` de cada proceso: constante propia (igual al `service.name` del diseño §3), siempre presente y sin depender de `OTEL_SERVICE_NAME`. */
export const PROCESS_SERVICE = {
  gateway: 'fp-gateway', graphql: 'fp-graphql', esb: 'fp-esb', inventory: 'fp-inventory', pricing: 'fp-pricing',
  ancillaries: 'fp-ancillaries', reservation: 'fp-reservation', ticketing: 'fp-ticketing', operations: 'fp-operations', webhooks: 'fp-webhooks'
} as const;
export type ProcessName = keyof typeof PROCESS_SERVICE;

const REQUEST_ID = /^[\w.:-]{1,128}$/;

/** El `request_id` de la cabecera o metadata si es seguro registrarlo; si no, uno generado por operación (mismo criterio en los 10 procesos). */
export function resolveRequestId(candidate: unknown): string {
  const value = Array.isArray(candidate) ? candidate[0] : candidate;
  return typeof value === 'string' && REQUEST_ID.test(value) ? value : randomUUID();
}

/** Fecha ISO 8601 de la línea. */
export function contractTimestamp(now: Date = new Date()): string { return now.toISOString(); }

/**
 * Opciones de pino de un proceso: las de `loggerOptions` (redacción y campos de traza intactos) más `service` constante y `timestamp` ISO 8601,
 * que se suma a `time`. Los demás campos salen de lo que cada operación ya registra (`rpc`, `correlationId`, `requestId`, `status`, `ms`...).
 */
export function contractLoggerOptions(process: ProcessName) {
  const service = PROCESS_SERVICE[process];
  return {
    ...loggerOptions,
    formatters: { log: (entry: Record<string, unknown>) => ({ ...entry, ...contractLogFields(entry, service) }) },
    timestamp: () => { const now = new Date(); return `,"time":${now.getTime()},"timestamp":"${contractTimestamp(now)}"`; }
  };
}
