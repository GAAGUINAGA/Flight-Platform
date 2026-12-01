/* global __dirname */
// F12d1 · TEL-I4 (audit-60 H2). El comparador de paridad detecta cambios reales y tolera solo lo de la lista cerrada (ADR-F12d1-06).
import { createRequire } from 'node:module';
import { join } from 'node:path';

interface Response { suite: string; test: string; order: number; method: string; path: string; status: number; headers: Record<string, string>; body: unknown }
interface Context { stats: Map<string, number>; renamer: { reset(): void } }
const normalizer = createRequire(join(__dirname, 'x.cjs'))('./response-normalize.cjs') as {
  compareResponses(off: Response, on: Response, ctxOff: Context, ctxOn: Context): { field: string } | undefined;
  forbiddenHeaders(response: Pick<Response, 'headers'>): string[];
  createStats(): Map<string, number>; createRenamer(): Context['renamer'];
};

const base = (overrides: Partial<Response> = {}): Response => ({
  suite: 's.spec.ts', test: 't', order: 1, method: 'POST', path: '/api/v2/vuelos/offers/hold', status: 201,
  headers: { 'content-type': 'application/json', 'content-length': '40', 'x-correlation-id': 'a1b2c3d4-0000-4000-8000-000000000001', date: 'Mon, 01 Dec 2026 10:00:00 GMT' },
  body: { holdId: 'a1b2c3d4-0000-4000-8000-000000000002', createdAt: '2026-12-01T10:00:00.000Z', total: 100 }, ...overrides
});
const compare = (off: Response, on: Response) => {
  const stats = normalizer.createStats();
  return normalizer.compareResponses(off, on, { stats, renamer: normalizer.createRenamer() }, { stats, renamer: normalizer.createRenamer() });
};

describe('TEL-I4 comparador de paridad', () => {
  it('lo que cambia por naturaleza (UUID, fecha, Date, longitud por ID) no es diferencia', () => {
    const on = base({ headers: { ...base().headers, 'x-correlation-id': 'ffffffff-0000-4000-8000-00000000000a', date: 'Mon, 01 Dec 2026 10:00:05 GMT', 'content-length': '41' }, body: { holdId: 'ffffffff-0000-4000-8000-00000000000b', createdAt: '2026-12-01T10:00:09.123Z', total: 100 } });
    expect(compare(base(), on)).toBeUndefined();
  });
  it('detecta una cabecera de más, un estado, un valor de cabecera y un campo del cuerpo', () => {
    expect(compare(base(), base({ headers: { ...base().headers, 'x-extra': '1' } }))?.field).toBe('cabeceras (nombres)');
    expect(compare(base(), base({ status: 200 }))?.field).toBe('estado');
    expect(compare(base(), base({ headers: { ...base().headers, 'content-type': 'text/plain' } }))?.field).toBe('cabecera content-type');
    expect(compare(base(), base({ body: { ...(base().body as object), total: 101 } }))?.field).toBe('cuerpo.total');
  });
  it('conserva las relaciones: un ID repetido que pasa a ser otro es diferencia', () => {
    const stats = normalizer.createStats(); const off = normalizer.createRenamer(); const on = normalizer.createRenamer();
    const id1 = 'a1b2c3d4-0000-4000-8000-000000000001'; const id2 = 'a1b2c3d4-0000-4000-8000-000000000002';
    const first = (id: string) => base({ body: { holdId: id } });
    expect(normalizer.compareResponses(first(id1), first(id2), { stats, renamer: off }, { stats, renamer: on })).toBeUndefined();
    expect(normalizer.compareResponses(first(id1), first(id1), { stats, renamer: off }, { stats, renamer: on })?.field).toBe('cuerpo.holdId');
  });
  it('content-length solo difiere sin cuerpo distinto; los nombres de cabeceras no se enmascaran nunca', () => {
    expect(compare(base(), base({ headers: { ...base().headers, 'content-length': '99' } }))).toBeUndefined();
    const without = { ...base().headers }; delete (without as Record<string, string | undefined>).date;
    expect(compare(base(), base({ headers: without }))?.field).toBe('cabeceras (nombres)');
  });
  it('las cabeceras de traza se reconocen en cualquier forma', () => {
    const names = ['traceparent', 'TraceState', 'traceresponse', 'Server-Timing', 'baggage', 'x-fp-traceparent'];
    expect(normalizer.forbiddenHeaders({ headers: Object.fromEntries(names.map((name) => [name, '1'])) })).toHaveLength(names.length);
    expect(normalizer.forbiddenHeaders({ headers: { 'x-correlation-id': '1', etag: 'x' } })).toEqual([]);
  });
});
