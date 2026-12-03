import { Metadata, status } from '@grpc/grpc-js';
import { type CallHandler, type ExecutionContext } from '@nestjs/common';
import { CONTRACT_LOG_FIELDS, InternalKeyInterceptor } from '@flight-platform/shared';
import { lastValueFrom, of, throwError } from 'rxjs';
import { DependencyUnavailable } from '../../src/application/ports';
import { LoggingInterceptor } from '../../src/infrastructure/grpc/filters';
import { createLogger } from '../../src/infrastructure/grpc/logger';

// audit-60 H3 y audit-61 H1 (endurecimiento): el registro de cada RPC de Operations lleva los 7 campos del contrato v2 §6 regla 4.
// Ahora la prueba usa el registrador REAL de producción (`createLogger`, el mismo del arranque) y el entorno de producción: no inyecta `service` ni
// `timestamp` en un registrador propio ni fija `OTEL_SERVICE_NAME`. La cadena de interceptores también es la real (`InternalKeyInterceptor` arma el contexto).
const KEY = 'test-internal-key-0123456789-abcdef';

function setup(requestId?: string) {
  const lines: Array<Record<string, unknown>> = [];
  const log = createLogger({ write: (line: string) => { lines.push(JSON.parse(line) as Record<string, unknown>); } });
  const metadata = new Metadata(); metadata.set('x-internal-key', KEY); metadata.set('x-correlation-id', 'corr-1'); if (requestId) metadata.set('x-request-id', requestId);
  const context = { switchToRpc: () => ({ getContext: () => metadata, getData: () => ({}) }), getHandler: () => function getFlightStatus() { /* nombre del RPC */ } } as unknown as ExecutionContext;
  const run = async (handler: CallHandler): Promise<void> => {
    await lastValueFrom(new InternalKeyInterceptor(KEY).intercept(context, { handle: () => of(null) } as CallHandler));
    await lastValueFrom(new LoggingInterceptor(log).intercept(context, handler));
  };
  return { lines, run };
}

describe('Operations: campos del contrato en los registros RPC (audit-60 H3, audit-61 H1)', () => {
  it('RPC exitoso: los 7 campos, status OK y request_id de la metadata', async () => {
    const { lines, run } = setup('req-42');
    await run({ handle: () => of({ ok: true }) } as CallHandler);
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0])).toEqual(expect.arrayContaining([...CONTRACT_LOG_FIELDS]));
    expect(lines[0]).toMatchObject({ service: 'fp-operations', operation: 'getFlightStatus', status: status.OK, correlation_id: 'corr-1', request_id: 'req-42', msg: 'rpc ok' });
    expect(typeof lines[0].latency_ms).toBe('number');
    expect(lines[0].timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(typeof lines[0].time).toBe('number'); // aditivo: `time` sigue
  });

  it('RPC fallido: los 7 campos con el código gRPC del resultado; sin x-request-id se genera uno', async () => {
    const { lines, run } = setup();
    await expect(run({ handle: () => throwError(() => new DependencyUnavailable()) } as CallHandler)).rejects.toBeDefined();
    expect(Object.keys(lines[0])).toEqual(expect.arrayContaining([...CONTRACT_LOG_FIELDS]));
    expect(lines[0]).toMatchObject({ service: 'fp-operations', operation: 'getFlightStatus', status: status.UNAVAILABLE, correlation_id: 'corr-1', msg: 'rpc error' });
    expect(lines[0].request_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('un x-request-id con caracteres no seguros no se registra: se genera otro', async () => {
    const { lines, run } = setup('mal id;{"x":1}') // la metadata real de gRPC ya rechaza saltos de línea; esto es ASCII legal pero no seguro de registrar;
    await run({ handle: () => of(1) } as CallHandler);
    expect(lines[0].request_id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
