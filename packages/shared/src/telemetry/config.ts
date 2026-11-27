import process from 'node:process';
// Lector de configuración de la telemetría (F12d-1, T1). Sin dependencias: lo importa el arranque antes que cualquier otro módulo.
export type TelemetryEnv = Record<string, string | undefined>;
export type TelemetryTarget = 'none' | 'lab';

export interface TelemetryConfig {
  enabled: boolean;
  target: TelemetryTarget;
  serviceName: string;
  serviceVersion?: string;
  environment: 'local' | 'produccion';
  endpoint: string;
  requestRatio: number;
  schedulerRatio: number;
  /** Orígenes propios hacia los que se inyecta contexto ("host", "host:puerto" o URL). */
  propagateTo: string[];
  /** El borde (Gateway, GraphQL) trata un `traceparent` sin `x-fp-traceparent` como externo. */
  edge: boolean;
}

export const SCHEDULER_SPAN_PREFIX = 'scheduler.';
export const DEFAULT_ENDPOINT = 'http://127.0.0.1:4318';
const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];
// Gateway 3000, ESB 3100, GraphQL 4000 y los siete servicios gRPC 50051-50057 (scripts/local-platform/common.ps1).
const LOCAL_PORTS = [3000, 3100, 4000, 50051, 50052, 50053, 50054, 50055, 50056, 50057];
export const DEFAULT_PROPAGATE_TO = LOCAL_HOSTS.flatMap((host) => LOCAL_PORTS.map((port) => `${host}:${port}`));
const EDGE_SERVICES = new Set(['fp-gateway', 'fp-graphql']);

function ratio(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

function list(value: string | undefined, fallback: string[]): string[] {
  if (value === undefined || value.trim() === '') return fallback;
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

/** `service.name` por omisión a partir del archivo de arranque (`.../inventory-service/dist/main.js` → `fp-inventory`). */
export function serviceNameFromEntry(entry: string | undefined): string {
  const path = (entry ?? '').replace(/\\/g, '/');
  const service = /\/([a-z]+)-service\//.exec(path)?.[1];
  if (service) return `fp-${service}`;
  if (/\/api-gateway\//.test(path)) return 'fp-gateway';
  if (/\/platform\/graphql\//.test(path)) return 'fp-graphql';
  return 'fp-unknown';
}

export function readTelemetryConfig(env: TelemetryEnv = process.env, entry: string | undefined = process.argv[1]): TelemetryConfig {
  const rawTarget = (env.TELEMETRY_TARGET ?? 'none').trim().toLowerCase() || 'none';
  if (rawTarget === 'google') throw new Error('TELEMETRY_TARGET=google corresponde a F12d4 y aún no está disponible: usa none o lab');
  if (rawTarget !== 'none' && rawTarget !== 'lab') throw new Error(`TELEMETRY_TARGET inválido: usa none o lab`);
  const disabled = (env.OTEL_SDK_DISABLED ?? '').trim().toLowerCase() === 'true';
  const serviceName = env.OTEL_SERVICE_NAME?.trim() || serviceNameFromEntry(entry);
  return {
    enabled: rawTarget === 'lab' && !disabled,
    target: rawTarget,
    serviceName,
    serviceVersion: env.OTEL_SERVICE_VERSION?.trim() || env.GIT_SHA?.trim() || undefined,
    environment: rawTarget === 'lab' || env.INTEGRATION_LOCAL === 'true' ? 'local' : 'produccion',
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || DEFAULT_ENDPOINT,
    requestRatio: ratio(env.FP_TRACE_REQUEST_RATIO, 1),
    schedulerRatio: ratio(env.FP_TRACE_SCHEDULER_RATIO, 0.05),
    propagateTo: list(env.FP_TRACE_PROPAGATE_TO, DEFAULT_PROPAGATE_TO),
    edge: EDGE_SERVICES.has(serviceName)
  };
}
