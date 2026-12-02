/* global __dirname */
// F12d1 · TEL-I4 (audit-60 H2, audit-61 H3). El comparador de paridad tolera SOLO lo de la lista cerrada (ADR-F12d1-06) y detecta un cambio real
// dentro de la zona de cada regla. Para cada regla hay un caso que SÍ se tolera (la diferencia legítima que la motivó) y uno que NO.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

interface Response { suite: string; test: string; order: number; method: string; path: string; status: number; headers: Record<string, string>; body: unknown; bodyBytes?: number }
interface Exclusion { id: string; suite: string; test: string; method: string; path: string; ordinal: number; status: number }
interface Context { stats: Map<string, number>; renamer: { reset(): void } }
const normalizer = createRequire(join(__dirname, 'x.cjs'))('./response-normalize.cjs') as {
  compareResponses(off: Response, on: Response, ctxOff: Context, ctxOn: Context): { field: string } | undefined;
  forbiddenHeaders(response: Pick<Response, 'headers'>): string[];
  createStats(): Map<string, number>; createRenamer(): Context['renamer'];
  UNORDERED_LISTS: Array<{ endpoint: string; keys: string[]; numbers?: boolean }>;
  FLIGHT_CONSTANT_FIELDS: Array<{ endpoint: string; field: string }>;
  EXCLUSIONS: Exclusion[];
  applyExclusions(off: Response[], on: Response[], exclusions?: Exclusion[]): { skip?: Set<number>; applied?: Array<{ id: string; ordinal: number }>; failure?: { field: string } };
};

const U = (n: number): string => `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** Respuesta con `content-length` y `bodyBytes` coherentes con el cuerpo, como las capturas reales. */
const make = (body: unknown, extra: Partial<Response> = {}, headers: Record<string, string> = {}): Response => {
  const bytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
  return {
    suite: 's.spec.ts', test: 't', order: 1, method: 'POST', path: '/api/v2/vuelos/offers/hold', status: 201, bodyBytes: bytes, body,
    headers: { 'content-type': 'application/json', 'content-length': String(bytes), 'x-correlation-id': U(1), date: 'Mon, 01 Dec 2026 10:00:00 GMT', etag: 'W/"1-a"', ...headers }, ...extra
  };
};
const compare = (off: Response, on: Response) => {
  const stats = normalizer.createStats();
  return normalizer.compareResponses(off, on, { stats, renamer: normalizer.createRenamer() }, { stats, renamer: normalizer.createRenamer() });
};
const without = (response: Response, name: string): Response => { const headers = { ...response.headers }; delete headers[name]; return { ...response, headers }; };
const withHeader = (response: Response, name: string, value: string): Response => ({ ...response, headers: { ...response.headers, [name]: value } });
const at = (path: string, body: unknown, method = 'GET'): Response => make(body, { path, method, status: 200 });

describe('TEL-I4 comparador de paridad: lo que se tolera y lo que no, regla por regla', () => {
  it('dos respuestas iguales no difieren', () => { expect(compare(make({ total: 100 }), make({ total: 100 }))).toBeUndefined(); });

  it('el estado, un campo del cuerpo, una cabecera de más o un valor de cabecera distinto siempre son diferencia', () => {
    expect(compare(make({ total: 1 }), make({ total: 1 }, { status: 200 }))?.field).toBe('estado');
    expect(compare(make({ total: 100 }), make({ total: 101 }))?.field).toBe('cuerpo.total');
    expect(compare(make({ total: 1 }), withHeader(make({ total: 1 }), 'x-extra', '1'))?.field).toBe('cabeceras (nombres)');
    expect(compare(make({ total: 1 }), withHeader(make({ total: 1 }), 'content-type', 'text/plain'))?.field).toBe('cabecera content-type');
  });

  it('R-H1 Date: otra hora se tolera; quitar la cabecera no', () => {
    expect(compare(make({ a: 1 }), withHeader(make({ a: 1 }), 'date', 'Mon, 01 Dec 2026 10:00:09 GMT'))).toBeUndefined();
    expect(compare(make({ a: 1 }), without(make({ a: 1 }), 'date'))?.field).toBe('cabeceras (nombres)');
  });
  it('R-H2 ETag: otro hash se tolera; quitar la cabecera no', () => {
    expect(compare(make({ a: 1 }), withHeader(make({ a: 1 }), 'etag', 'W/"1-zzz"'))).toBeUndefined();
    expect(compare(make({ a: 1 }), without(make({ a: 1 }), 'etag'))?.field).toBe('cabeceras (nombres)');
  });
  it('R-H3 X-Correlation-Id: otro UUID se tolera; texto distinto fuera del UUID no', () => {
    expect(compare(make({ a: 1 }), withHeader(make({ a: 1 }), 'x-correlation-id', U(2)))).toBeUndefined();
    expect(compare(withHeader(make({ a: 1 }), 'x-correlation-id', 'corr-a'), withHeader(make({ a: 1 }), 'x-correlation-id', 'corr-b'))?.field).toBe('cabecera x-correlation-id');
  });
  it('R-H5 Location: otro UUID se tolera; otra ruta no', () => {
    const loc = (value: string) => withHeader(make({ a: 1 }), 'location', value);
    expect(compare(loc(`/api/v2/bookings/${U(5)}`), loc(`/api/v2/bookings/${U(6)}`))).toBeUndefined();
    expect(compare(loc(`/api/v2/bookings/${U(5)}`), loc(`/api/v2/holds/${U(6)}`))?.field).toBe('cabecera location');
  });
  it('R-B1 UUID en el cuerpo: otro UUID se tolera; romper la relación de igualdad no', () => {
    expect(compare(make({ holdId: U(1) }), make({ holdId: U(2) }))).toBeUndefined();
    expect(compare(make({ a: U(1), b: U(1) }), make({ a: U(1), b: U(2) }))?.field).toBe('cuerpo.b');
  });
  it('R-B2 identificadores generados (pnr): otro valor se tolera; el mismo valor que pasa a ser dos distintos no', () => {
    expect(compare(make({ pnr: 'ABC123' }), make({ pnr: 'XYZ789' }))).toBeUndefined();
    expect(compare(make({ pnr: 'ABC123', ref: 'ABC123' }), make({ pnr: 'XYZ789', ref: 'OTRO11' }))?.field).toBe('cuerpo.ref');
  });
  it('R-B3 fecha-hora ISO: otra hora se tolera; un valor que deja de ser fecha no', () => {
    expect(compare(make({ createdAt: '2026-12-01T10:00:00.000Z' }), make({ createdAt: '2026-12-01T10:00:09.123Z' }))).toBeUndefined();
    expect(compare(make({ createdAt: '2026-12-01T10:00:00.000Z' }), make({ createdAt: 'ayer' }))?.field).toBe('cuerpo.createdAt');
  });
  it('R-B4 ttl: otra cuenta regresiva se tolera; cambiar su tipo no', () => {
    expect(compare(make({ ttl: 100 }), make({ ttl: 97 }))).toBeUndefined();
    expect(compare(make({ ttl: 100 }), make({ ttl: '97' }))?.field).toBe('cuerpo.ttl');
  });
  it('R-B5 evt-vue-<n>: otra secuencia se tolera; otro prefijo no', () => {
    expect(compare(make({ id: 'evt-vue-5' }), make({ id: 'evt-vue-9' }))).toBeUndefined();
    expect(compare(make({ id: 'evt-vue-5' }), make({ id: 'evt-otro-5' }))?.field).toBe('cuerpo.id');
  });
  it('R-B6 datos que las suites sortean (FPnnnn, origin): otro valor se tolera; perderlo no', () => {
    expect(compare(make({ flight: 'FP1234', origin: 'LAX' }), make({ flight: 'FP9876', origin: 'JFK' }))).toBeUndefined();
    expect(compare(make({ origin: 'LAX' }), make({ origin: null }))?.field).toBe('cuerpo.origin');
    expect(compare(make({ flight: 'FP1234' }), make({ flight: 'XX1234' }))?.field).toBe('cuerpo.flight');
  });
  it('R-B7 seatNumber: otro asiento se tolera; que falte no', () => {
    expect(compare(make({ seatNumber: '1A' }), make({ seatNumber: '1B' }))).toBeUndefined();
    expect(compare(make({ seatNumber: '1A' }), make({}))?.field).toBe('cuerpo.seatNumber');
  });
  it('R-B8 uptime_seconds: otro valor se tolera; cambiar su tipo no', () => {
    expect(compare(make({ uptime_seconds: 10 }), make({ uptime_seconds: 25 }))).toBeUndefined();
    expect(compare(make({ uptime_seconds: 10 }), make({ uptime_seconds: '10' }))?.field).toBe('cuerpo.uptime_seconds');
  });
  it('R-B9 JWKS: otra llave (n, kid) se tolera; otro exponente no', () => {
    const jwks = (n: string, e: string) => at('/api/v2/.well-known/jwks.json', { keys: [{ kty: 'RSA', n, e, kid: n }] });
    expect(compare(jwks('AAAA', 'AQAB'), jwks('BBBB', 'AQAB'))).toBeUndefined();
    expect(compare(jwks('AAAA', 'AQAB'), jwks('AAAA', 'AQAC'))?.field).toBe('cuerpo.keys.0.e');
  });

  it('R-O1 listas de orden inestable: reordenar se tolera; un elemento con un valor distinto no (números incluidos)', () => {
    const list = (...items: Array<Record<string, unknown>>) => at('/flights/v1/admin/fares', { fares: items });
    expect(compare(list({ code: 'A', capacity: 10 }, { code: 'B', capacity: 20 }), list({ code: 'B', capacity: 20 }, { code: 'A', capacity: 10 }))).toBeUndefined();
    expect(compare(list({ code: 'A', capacity: 10 }, { code: 'B', capacity: 20 }), list({ code: 'B', capacity: 21 }, { code: 'A', capacity: 10 }))).toBeDefined();
    expect(compare(list({ code: 'A', capacity: 10 }), list({ code: 'A', capacity: 10 }, { code: 'B', capacity: 20 }))).toBeDefined();
    expect(compare(list({ code: 'A', note: 'x1' }), list({ code: 'A', note: 'x2' }))).toBeDefined(); // ninguna regla iguala cadenas distintas con dígitos
  });
  it('R-O2 (solo GET /api/admin/v1/flights y /operaciones/vuelos): números y el conteo de `message` de `items` se comparan por tipo; el resto no', () => {
    const page = (capacity: number, message: string, code = 'A') => at('/api/v2/vuelos/operaciones/vuelos', { items: [{ code, totalSeats: capacity, alerts: [{ message }] }] });
    expect(compare(page(8, 'Quedan 1 asientos en ECONOMY.'), page(2, 'Quedan 2 asientos en ECONOMY.'))).toBeUndefined();
    expect(compare(page(8, 'Quedan 1 asientos en ECONOMY.'), page(2, 'Quedan 2 asientos en BUSINESS.'))).toBeDefined(); // otra cabina: cadena distinta
    expect(compare(page(8, 'Quedan 1 asientos en ECONOMY.', 'A1'), page(8, 'Quedan 1 asientos en ECONOMY.', 'A2'))).toBeDefined(); // cadena distinta con dígitos
    const fares = (price: number) => at('/flights/v1/admin/fares', { fares: [{ code: 'Y', price }] });
    expect(compare(fares(10), fares(11))).toBeDefined(); // fuera de esos dos endpoints los números se comparan
  });
  it('R-O2: dentro de `items` un campo faltante, un campo extra y un cambio de tipo son diferencia; también un cambio de TEXTO (no de dígitos) en alerts[].message', () => {
    const page = (item: Record<string, unknown>, path = '/api/v2/vuelos/operaciones/vuelos') => at(path, { items: [item] });
    const full = { code: 'A', totalSeats: 8, alerts: [{ message: 'Quedan 1 asientos en ECONOMY.' }] };
    expect(compare(page(full), page({ code: 'A', alerts: full.alerts }))).toBeDefined(); // campo faltante (totalSeats)
    expect(compare(page(full), page({ ...full, extra: 1 }))).toBeDefined(); // campo extra
    expect(compare(page(full), page({ ...full, totalSeats: '8' }))).toBeDefined(); // número → cadena
    expect(compare(page(full), page({ ...full, totalSeats: null }))).toBeDefined(); // número → null
    expect(compare(page(full), page({ ...full, alerts: [{ message: 'Quedan 1 butacas en ECONOMY.' }] }))).toBeDefined(); // texto distinto
    expect(compare(page(full), page({ ...full, alerts: [{ message: 'Quedan 7 asientos en ECONOMY.' }] }))).toBeUndefined(); // solo el dígito
    const admin = (item: Record<string, unknown>) => page(item, '/api/admin/v1/flights');
    expect(compare(admin(full), admin({ ...full, totalSeats: '8' }))).toBeDefined(); // lo mismo en el otro listado
  });
  it('R-B6 (excepción acotada): el número de vuelo es constante solo en POST /api/v2/vuelos/bookings → flightNumber; en otro endpoint o campo sí es diferencia', () => {
    const web = (first: string, second: string) => make({ itineraries: [{ segments: [{ flightNumber: first }, { flightNumber: second }] }] }, { path: '/api/v2/vuelos/bookings', status: 201 });
    expect(compare(web('FP1111', 'FP2222'), web('FP1111', 'FP1111'))).toBeUndefined(); // la prueba reutilizó un vuelo existente
    expect(compare(web('FP1111', 'FP2222'), web('FP1111', 'XX2222'))).toBeDefined();
    const elsewhere = (first: string, second: string) => make({ itineraries: [{ segments: [{ flightNumber: first }, { flightNumber: second }] }] }, { path: '/api/v2/vuelos/offers', status: 200 });
    expect(compare(elsewhere('FP1111', 'FP2222'), elsewhere('FP1111', 'FP1111'))).toBeDefined(); // otro endpoint: la relación se conserva
    const otherField = (first: string, second: string) => make({ a: first, b: second }, { path: '/api/v2/vuelos/bookings', status: 201 });
    expect(compare(otherField('FP1111', 'FP2222'), otherField('FP1111', 'FP1111'))).toBeDefined(); // otro campo del mismo endpoint
  });
  it('lista `tickets` (GET /flights/v1/bookings/{id}/tickets): reordenar y cambiar IDs se tolera; un boleto de menos o de más no', () => {
    const listing = (...tickets: Array<Record<string, unknown>>) => at('/flights/v1/bookings/{bookingId}/tickets', { tickets });
    const t = (n: number) => ({ ticketNumber: `TKT${n}`, passenger: 'P1', status: 'ISSUED' });
    expect(compare(listing(t(1), { ...t(2), passenger: 'P2' }), listing({ ...t(8), passenger: 'P2' }, t(9)))).toBeUndefined();
    expect(compare(listing(t(1), t(2)), listing(t(1)))).toBeDefined();
    expect(compare(listing(t(1)), listing(t(1), t(2)))).toBeDefined();
    expect(compare(listing(t(1)), listing())).toBeDefined();
  });
  it('una lista tickets vacía contra una completa NO se tolera en ningún endpoint (la carrera se elimina en la prueba, no en el comparador)', () => {
    const booking = (...tickets: Array<Record<string, unknown>>) => make({ pnr: 'ABC123', passengers: [{ name: 'P0' }], tickets }, { path: '/flights/v1/bookings', status: 201 });
    const t = { ticketNumber: 'TKT1', status: 'ISSUED' };
    expect(compare(booking(), booking(t))).toBeDefined();
    expect(compare(booking(t), booking())).toBeDefined();
    expect(compare(booking(t), booking(t, { ...t, ticketNumber: 'TKT2' }))).toBeDefined();
    expect(compare(booking(t), booking({ ...t, status: 'VOID' }))).toBeDefined();
    expect(compare(booking(t), booking({ ...t, ticketNumber: 'TKT9' }))).toBeUndefined(); // solo cambia el ID generado (R-B2)
  });
  it('R-O1 sin lista fuera de los endpoints de la constante: el orden en otro endpoint sí es diferencia', () => {
    const other = (...items: string[]) => at('/api/v2/otro', { items });
    expect(compare(other('a', 'b'), other('b', 'a'))).toBeDefined();
  });

  it('Content-Length: debe coincidir con los bytes del cuerpo crudo de cada modo; si coincide, tolera cuerpos de distinta longitud con el mismo contenido normalizado', () => {
    const off = make({ ttl: 100 }); const on = make({ ttl: 1000 });
    expect(off.headers['content-length']).not.toBe(on.headers['content-length']);
    expect(compare(off, on)).toBeUndefined();
  });
  it('Content-Length que no coincide con el cuerpo es diferencia, en cualquiera de los dos modos y aunque los cuerpos sean idénticos', () => {
    const good = make({ total: 1 });
    expect(compare(good, withHeader(good, 'content-length', '999'))?.field).toBe('content-length contra el cuerpo');
    expect(compare(withHeader(good, 'content-length', '999'), good)?.field).toBe('content-length contra el cuerpo');
    expect(compare(good, { ...good, bodyBytes: undefined })?.field).toBe('content-length contra el cuerpo');
  });

  it('la lista de endpoints de R-O1 es la de la tabla de ADR-F12d1-06', () => {
    const adr = readFileSync(join(__dirname, '..', '..', 'docs', 'dev', 'adr', 'ADR-F12d1-06-paridad-real-de-respuestas.md'), 'utf8');
    const documented = [...adr.matchAll(/^\|\s*R-O1\s*\|\s*`([A-Z]+ [^`]+)`\s*\|\s*([^|]+?)\s*\|/gm)].map((m) => ({ endpoint: m[1], keys: m[2].split(',').map((k) => k.replace(/`/g, '').trim()).sort() }));
    const actual = normalizer.UNORDERED_LISTS.map((item) => ({ endpoint: item.endpoint, keys: [...item.keys].sort() }));
    expect(documented.sort((a, b) => a.endpoint.localeCompare(b.endpoint))).toEqual(actual.sort((a, b) => a.endpoint.localeCompare(b.endpoint)));
    expect(documented).toHaveLength(8);
    const numbers = [...adr.matchAll(/^\|\s*R-O2\s*\|\s*`([A-Z]+ [^`]+)`/gm)].map((m) => m[1]).sort();
    expect(numbers).toEqual(normalizer.UNORDERED_LISTS.filter((item) => item.numbers).map((item) => item.endpoint).sort());
    expect(numbers).toHaveLength(2);
    const flights = [...adr.matchAll(/^\|\s*R-B6\s*\|\s*`([A-Z]+ [^`]+)`\s*\|\s*`([^`]+)`/gm)].map((m) => ({ endpoint: m[1], field: m[2] }));
    expect(flights).toEqual(normalizer.FLIGHT_CONSTANT_FIELDS);
  });

  it('las cabeceras de traza se reconocen en cualquier forma', () => {
    const names = ['traceparent', 'TraceState', 'traceresponse', 'Server-Timing', 'baggage', 'x-fp-traceparent'];
    expect(normalizer.forbiddenHeaders({ headers: Object.fromEntries(names.map((name) => [name, '1'])) })).toHaveLength(names.length);
    expect(normalizer.forbiddenHeaders({ headers: { 'x-correlation-id': '1', etag: 'x' } })).toEqual([]);
  });
});

describe('T21b exclusión acotada de la carrera de tickets (respuesta #64) y verificación compensatoria', () => {
  const SUITE = 's.spec.ts'; const TEST = 'compra';
  const exclusion: Exclusion = { id: 'X-T', suite: SUITE, test: TEST, method: 'POST', path: '/flights/v1/bookings', ordinal: 2, status: 201 };
  const row = (order: number, method: string, path: string, status: number, body: unknown, test = TEST): Response => ({ suite: SUITE, test, order, method, path, status, headers: {}, body });
  /** POST 503, POST 201 (la excluida, ordinal 2), lectura ajena 404 y lectura propia 200 con los boletos indicados. */
  const sequence = (tickets: Array<{ status: string }> | undefined, test = TEST): Response[] => [
    row(1, 'POST', '/flights/v1/bookings', 503, {}, test),
    row(2, 'POST', '/flights/v1/bookings', 201, { bookingId: 'b1', tickets: [] }, test),
    row(3, 'GET', '/flights/v1/bookings/{bookingId}', 404, {}, test),
    ...(tickets ? [row(4, 'GET', '/flights/v1/bookings/{bookingId}', 200, { bookingId: 'b1', tickets }, test)] : [])
  ];
  const issued = [{ status: 'ISSUED' }];
  const copy = (items: Response[]): Response[] => items.map((item) => ({ ...item }));

  it('se aplica solo a esa respuesta: la misma ruta en otra prueba y las demás respuestas se comparan normal', () => {
    const off = [...sequence(issued), ...sequence(issued, 'otra prueba')];
    const result = normalizer.applyExclusions(off, copy(off), [exclusion]);
    expect(result.failure).toBeUndefined();
    expect([...(result.skip ?? [])]).toEqual([1]);
    expect(result.applied).toHaveLength(1);
  });
  it('una suite que no está en el grupo no activa la exclusión ni la hace fallar', () => {
    const other = [{ ...row(1, 'GET', '/x', 200, {}), suite: 'otra.spec.ts' }];
    const result = normalizer.applyExclusions(other, copy(other), [exclusion]);
    expect(result.failure).toBeUndefined(); expect(result.skip?.size).toBe(0);
  });
  it('una exclusión que no coincide con nada hace fallar (otro ordinal, otra ruta, otra prueba o otro estado)', () => {
    const base = sequence(issued);
    expect(normalizer.applyExclusions(base, copy(base), [{ ...exclusion, ordinal: 5 }]).failure?.field).toContain('no coincide');
    expect(normalizer.applyExclusions(base, copy(base), [{ ...exclusion, path: '/flights/v1/otra' }]).failure?.field).toContain('no coincide');
    expect(normalizer.applyExclusions(base, copy(base), [{ ...exclusion, test: 'prueba renombrada' }]).failure?.field).toContain('no coincide');
    expect(normalizer.applyExclusions(base, copy(base), [{ ...exclusion, ordinal: 1 }]).failure?.field).toContain('estado'); // el ordinal 1 es el 503
  });
  it('la verificación compensatoria falla si la lectura posterior no trae un boleto ISSUED', () => {
    for (const tickets of [[], [{ status: 'VOIDED' }]]) {
      const off = sequence(tickets);
      expect(normalizer.applyExclusions(off, copy(off), [exclusion]).failure?.field).toContain('no trae un boleto ISSUED');
    }
  });
  it('la verificación falla con un mensaje claro si no hay lectura posterior capturada', () => {
    const off = sequence(undefined);
    expect(normalizer.applyExclusions(off, copy(off), [exclusion]).failure?.field).toContain('no hay una lectura posterior');
  });
  it('la verificación se hace en AMBOS modos: si falla solo la encendida, falla', () => {
    expect(normalizer.applyExclusions(sequence(issued), sequence([{ status: 'PENDING' }]), [exclusion]).failure?.field).toContain('encendida');
  });
  it('la lectura ajena (404) no cuenta como lectura posterior y una lectura de otra reserva se ignora', () => {
    const other = row(3, 'GET', '/flights/v1/bookings/{bookingId}', 200, { bookingId: 'otra', tickets: [{ status: 'VOIDED' }] });
    const off = [sequence(issued)[0], sequence(issued)[1], other, ...sequence(issued).slice(3)];
    expect(normalizer.applyExclusions(off, copy(off), [exclusion]).failure).toBeUndefined();
  });
  it('la exclusión real apunta a la respuesta #64 de la prueba PLT-A/B e I5/I6, por ordinal', () => {
    expect(normalizer.EXCLUSIONS).toEqual([expect.objectContaining({ suite: 'platform/api-gateway/test/e2e/real-stack.e2e.spec.ts', method: 'POST', path: '/flights/v1/bookings', ordinal: 7, status: 201, test: expect.stringContaining('PLT-A/B e I5/I6') })]);
  });
});
