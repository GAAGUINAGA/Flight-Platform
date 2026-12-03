import { type TelemetryEnv } from './config';
import process from 'node:process';
// Campos de traza y del contrato v2 §6 regla 4 para los registros (F12d-1, T7; diseño §5). Solo agrega: nunca quita campos actuales.
import { trace } from '@opentelemetry/api';

export type LogFields = Record<string, string | number | boolean>;

/** `trace_id`, `span_id` y `trace_flags` del span activo; sin span activo no hay campos (nunca vacíos). */
export function traceLogFields(env: TelemetryEnv = process.env): LogFields {
  const span = trace.getActiveSpan();
  const context = span?.spanContext();
  if (!context || !trace.isSpanContextValid(context)) return {};
  const fields: LogFields = { trace_id: context.traceId, span_id: context.spanId, trace_flags: context.traceFlags.toString(16).padStart(2, '0') };
  // Preparados para F12d4: activos solo con TELEMETRY_TARGET=google (campos especiales de Cloud Logging).
  const project = env.GOOGLE_CLOUD_PROJECT?.trim();
  if (env.TELEMETRY_TARGET === 'google' && project) {
    fields['logging.googleapis.com/trace'] = `projects/${project}/traces/${context.traceId}`;
    fields['logging.googleapis.com/spanId'] = context.spanId;
    fields['logging.googleapis.com/trace_sampled'] = (context.traceFlags & 1) === 1;
  }
  return fields;
}

function pickDefined(candidates: Array<[string, unknown]>, source: Record<string, unknown>): LogFields {
  const fields: LogFields = {};
  for (const [name, value] of candidates) {
    if (name in source || value === undefined || value === null || value === '') continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') fields[name] = value;
  }
  return fields;
}

/** Campos del contrato derivados de los nombres que cada servicio ya usa (`correlationId`, `rpc`, `ms`, `responseTime`...). */
export function contractLogFields(entry: Record<string, unknown>, service: string | undefined = process.env.OTEL_SERVICE_NAME): LogFields {
  const res = entry.res as { statusCode?: unknown } | undefined;
  return pickDefined([
    ['service', service],
    ['correlation_id', entry.correlationId],
    ['request_id', entry.requestId],
    ['operation', entry.rpc ?? entry.operation],
    ['status', entry.status ?? res?.statusCode ?? entry.httpStatus ?? entry.outcome],
    ['latency_ms', entry.ms ?? entry.latencyMs ?? entry.responseTime]
  ], entry);
}
