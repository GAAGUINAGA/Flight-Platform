import process from 'node:process';
/** Registro JSON de una línea por petición. Sin PII: solo plantilla de ruta, estado, duración, ids de correlación/traza y el `sub` con hash (diseño §2.6). */
export interface LogEntry {
  operation: string; status: number; outcome: 'ok' | 'error' | 'rejected'; ms: number; gatewayCalls: number;
  correlationId: string; requestId: string; traceId?: string; spanId?: string; errorCode?: string; ownerId?: string;
  /** Ruta (sin valores) del campo de una respuesta que no cumplió el contrato (validación de salida, MOVIL #5). */ contractViolation?: string;
}
export interface Logger { record(entry: LogEntry): void }

export class JsonLogger implements Logger {
  constructor(private readonly write: (line: string) => void = (line) => process.stdout.write(`${line}\n`), private readonly service = 'mobile-bff') {}
  record(entry: LogEntry): void {
    // Nombres de F12d (`correlation_id`, `trace_id`...) junto a `correlationId` (el de los servicios actuales).
    this.write(JSON.stringify({
      timestamp: new Date().toISOString(), level: entry.outcome === 'error' ? 'error' : 'info', service: this.service,
      correlation_id: entry.correlationId, correlationId: entry.correlationId, request_id: entry.requestId,
      ...(entry.traceId ? { trace_id: entry.traceId } : {}), ...(entry.spanId ? { span_id: entry.spanId } : {}),
      operation: entry.operation, outcome: entry.outcome, status: entry.status, latency_ms: entry.ms, ms: entry.ms, gatewayCalls: entry.gatewayCalls,
      ...(entry.errorCode ? { errorCode: entry.errorCode } : {}), ...(entry.ownerId ? { ownerId: entry.ownerId } : {}), ...(entry.contractViolation ? { contractViolation: entry.contractViolation } : {})
    }));
  }
}
export class MemoryLogger implements Logger { readonly entries: LogEntry[] = []; record(entry: LogEntry): void { this.entries.push(entry); } }
