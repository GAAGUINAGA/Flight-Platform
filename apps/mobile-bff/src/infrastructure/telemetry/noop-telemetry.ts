import type { SpanHandle, Telemetry } from '../../application/ports';

/**
 * Implementación vacía del puerto `Telemetry` (M1). F12d aportará el adaptador OpenTelemetry (no se agrega ninguna dependencia de OTel aquí).
 * Nombres alineados con `packages/shared/src/telemetry` de F12d: `trace_id`, `span_id`, `trace_flags`, `correlation_id`, `request_id`, `operation`, `service`.
 */
const span: SpanHandle = { setAttribute: () => undefined, end: () => undefined };
export class NoopTelemetry implements Telemetry {
  startSpan(): SpanHandle { return span; }
  recordError(): void { /* sin efecto */ }
}
