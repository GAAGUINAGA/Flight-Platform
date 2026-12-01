import { status } from '@grpc/grpc-js';
import { type CallHandler, type ExecutionContext } from '@nestjs/common';
import { loggerOptions, requestContextFromMetadata } from '@flight-platform/shared';
import pino from 'pino';
import { lastValueFrom, of, throwError } from 'rxjs';
import { DependencyUnavailable } from '../../src/application/ports';
import { LoggingInterceptor } from '../../src/infrastructure/grpc/filters';

// audit-60 H3: el registro de cada RPC de Operations lleva los 7 campos del contrato v2 §6 regla 4.
const CONTRACT_FIELDS = ['service', 'operation', 'status', 'latency_ms', 'correlation_id', 'request_id', 'timestamp'];

jest.mock('@flight-platform/shared', () => {
  const actual = jest.requireActual('@flight-platform/shared');
  return { ...actual, requestContextFromMetadata: jest.fn() };
});

function setup(requestId?: string) {
  const lines: Array<Record<string, unknown>> = [];
  const log = pino({ ...loggerOptions, base: { service: 'fp-operations' }, timestamp: () => `,"timestamp":"${new Date().toISOString()}"` }, { write: (line: string) => { lines.push(JSON.parse(line) as Record<string, unknown>); } });
  const headers: Record<string, string> = { ...(requestId ? { 'x-request-id': requestId } : {}) };
  const metadata = { get: (key: string) => (headers[key] ? [headers[key]] : []) };
  (requestContextFromMetadata as jest.Mock).mockReturnValue({ correlationId: 'corr-1' });
  const context = { switchToRpc: () => ({ getContext: () => metadata }), getHandler: () => function getFlightStatus() { /* nombre del RPC */ } } as unknown as ExecutionContext;
  return { lines, interceptor: new LoggingInterceptor(log), context };
}

describe('Operations: campos del contrato en los registros RPC (audit-60 H3)', () => {
  it('RPC exitoso: los 7 campos, status OK y request_id de la metadata', async () => {
    const { lines, interceptor, context } = setup('req-42');
    await lastValueFrom(interceptor.intercept(context, { handle: () => of({ ok: true }) } as CallHandler));
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0])).toEqual(expect.arrayContaining(CONTRACT_FIELDS));
    expect(lines[0]).toMatchObject({ service: 'fp-operations', operation: 'getFlightStatus', status: status.OK, correlation_id: 'corr-1', request_id: 'req-42', msg: 'rpc ok' });
    expect(typeof lines[0].latency_ms).toBe('number');
  });

  it('RPC fallido: los 7 campos con el código gRPC del resultado; sin x-request-id usa la correlación', async () => {
    const { lines, interceptor, context } = setup();
    await expect(lastValueFrom(interceptor.intercept(context, { handle: () => throwError(() => new DependencyUnavailable()) } as CallHandler))).rejects.toBeDefined();
    expect(Object.keys(lines[0])).toEqual(expect.arrayContaining(CONTRACT_FIELDS));
    expect(lines[0]).toMatchObject({ operation: 'getFlightStatus', status: status.UNAVAILABLE, correlation_id: 'corr-1', request_id: 'corr-1', msg: 'rpc error' });
  });

  it('un x-request-id con caracteres no seguros no se registra', async () => {
    const { lines, interceptor, context } = setup('mal id\n{"x":1}');
    await lastValueFrom(interceptor.intercept(context, { handle: () => of(1) } as CallHandler));
    expect(lines[0].request_id).toBe('corr-1');
  });
});
