import { describe, expect, it } from '@jest/globals';
import { JsonLogger } from '../src/infrastructure/logger';

// Campos del contrato v2 §6 regla 4 y de F12d (packages/shared/src/telemetry/log-fields.ts, `contractLogFields`/`traceLogFields`): el BFF los escribe con esos mismos nombres.
describe('JsonLogger', () => {
  const entry = { operation: 'GET /mobile/v1/airports', status: 200, outcome: 'ok' as const, ms: 12, gatewayCalls: 1, correlationId: 'c-1', requestId: 'r-1', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) };
  const line = (e = entry): Record<string, unknown> => { const lines: string[] = []; new JsonLogger((l) => lines.push(l)).record(e); return JSON.parse(lines[0]) as Record<string, unknown>; };

  it('usa los nombres del contrato y de la traza', () => {
    expect(line()).toMatchObject({ service: 'mobile-bff', correlation_id: 'c-1', request_id: 'r-1', trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16), operation: 'GET /mobile/v1/airports', status: 200, latency_ms: 12 });
    expect(typeof line().timestamp).toBe('string');
  });

  it('conserva los nombres propios y no escribe campos de traza vacíos', () => {
    const withoutTrace: Record<string, unknown> = { ...entry }; delete withoutTrace.traceId; delete withoutTrace.spanId;
    const out = line(withoutTrace as unknown as typeof entry);
    expect(out).toMatchObject({ correlationId: 'c-1', ms: 12 });
    expect(out).not.toHaveProperty('trace_id'); expect(out).not.toHaveProperty('span_id');
  });
});
