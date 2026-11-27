import process from 'node:process';
import { contractLogFields, traceLogFields } from '@flight-platform/shared';
import type { OperationLogEntry, OperationLogger } from '../../application/ports';

/**
 * Una línea JSON por operación (formato que Cloud Run entiende: `severity`, `message`). Solo nombre, resultado, código y latencia:
 * nunca `input`, identidad, llave ni mensajes del servicio. F12d-1 (T7): se AGREGAN `trace_id`/`span_id`/`trace_flags` (mixin) y los campos
 * del contrato v2 §6 regla 4 (`service`, `status`, `latency_ms`, `correlation_id`) sin quitar ninguno de los actuales.
 */
export class JsonOperationLogger implements OperationLogger {
  constructor(
    private readonly write: (line: string) => void = (line) => { process.stdout.write(line); },
    private readonly mixin: () => Record<string, string | number | boolean> = () => traceLogFields(),
    private readonly service: string | undefined = process.env.OTEL_SERVICE_NAME || 'fp-esb'
  ) {}
  record(entry: OperationLogEntry): void {
    const line = { severity: entry.outcome === 'ok' ? 'INFO' : 'WARNING', message: 'esb operation', ...entry };
    this.write(`${JSON.stringify({ ...line, ...contractLogFields(line, this.service), ...this.mixin() })}\n`);
  }
}
