import process from 'node:process';
import { contractLogFields, contractTimestamp, PROCESS_SERVICE, resolveRequestId, traceLogFields } from '@flight-platform/shared';
import type { OperationLogEntry, OperationLogger } from '../../application/ports';

/**
 * Una línea JSON por operación (formato que Cloud Run entiende: `severity`, `message`). Solo nombre, resultado, código y latencia:
 * nunca `input`, identidad, llave ni mensajes del servicio. F12d-1 (T7): se AGREGAN `trace_id`/`span_id`/`trace_flags` (mixin) y los campos
 * del contrato v2 §6 regla 4 (`service`, `operation`, `status`, `latency_ms`, `correlation_id`, `request_id`, `timestamp`) sin quitar ninguno de los
 * actuales (F12d1, audit-61 H1; ADR-F12d1-07). `service` es constante; `status` es el código HTTP de la respuesta; `request_id` es el de la
 * cabecera `x-request-id` si es seguro y, si no, uno generado por operación.
 */
export class JsonOperationLogger implements OperationLogger {
  constructor(
    private readonly write: (line: string) => void = (line) => { process.stdout.write(line); },
    private readonly mixin: () => Record<string, string | number | boolean> = () => traceLogFields(),
    private readonly service: string = PROCESS_SERVICE.esb
  ) {}
  record(entry: OperationLogEntry): void {
    const line = { severity: entry.outcome === 'ok' ? 'INFO' : 'WARNING', message: 'esb operation', ...entry, requestId: resolveRequestId(entry.requestId) };
    this.write(`${JSON.stringify({ ...line, ...contractLogFields(line, this.service), timestamp: contractTimestamp(), ...this.mixin() })}\n`);
  }
}
