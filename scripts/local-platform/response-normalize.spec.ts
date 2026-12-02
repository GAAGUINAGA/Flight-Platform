/* global __dirname */
// F12d1 · TEL-I4 (audit-60 H2, audit-61 H3). El comparador de paridad tolera SOLO lo de la lista cerrada (ADR-F12d1-06) y detecta un cambio real
// dentro de la zona de cada regla. Para cada regla hay un caso que SÍ se tolera (la diferencia legítima que la motivó) y uno que NO.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

interface Response { suite: string; test: string; order: number; method: string; path: string; status: number; headers: Record<string, string>; body: unknown; bodyBytes?: number }
interface Context { stats: Map<string, number>; renamer: { reset(): void } }
const normalizer = createRequire(join(__dirname, 'x.cjs'))('./response-normalize.cjs') as {
  compareResponses(off: Response, on: Response, ctxOff: Context, ctxOn: Context): { field: string } | undefined;
  forbiddenHeaders(response: Pick<Response, 'headers'>): string[];
  createStats(): Map<string, number>; createRenamer(): Context['renamer'];
  UNORDERED_LISTS: Array<{ endpoint: string; keys: string[]; numbers?: boolean }>;
  FLIGHT_CONSTANT_FIELDS: Array<{ endpoint: string; field: string }>;
  applyTicketsClass(off: Response[], on: Response[]): { strip: Set<number>; cases: Array<{ test: string; ordinal: number }>; checked: number; failure?: { field: string; suite?: string; test?: string } };
  stripTickets(response: Response): Response;
  RULE_SCOPES: { headers: Array<{ id: string; name: string }>; 'R-B9': { endpoints: string[]; fields: string[] } } & Record<string, unknown>;
  RULES: string[];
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
  it('R-B3 sin numeración: dos horas que coinciden por azar en respuestas distintas no son diferencia; las relaciones de IDs sí se conservan', () => {
    const stats = normalizer.createStats(); const off = { stats, renamer: normalizer.createRenamer() }; const on = { stats, renamer: normalizer.createRenamer() };
    const at = (value: string, order: number) => make({ departure: { at: value } }, { order });
    // #256: 14:00 en ambos; #521: apagada 14:49, encendida 14:00 (coincide con una ya vista): antes desfasaba la numeración
    expect(normalizer.compareResponses(at('2026-12-08T14:00:00.000Z', 1), at('2026-12-08T14:00:00.000Z', 1), off, on)).toBeUndefined();
    expect(normalizer.compareResponses(at('2026-12-08T14:49:00.000Z', 2), at('2026-12-08T14:00:00.000Z', 2), off, on)).toBeUndefined();
    const id = (value: string, order: number) => make({ holdId: value }, { order });
    expect(normalizer.compareResponses(id(U(1), 3), id(U(1), 3), off, on)).toBeUndefined();
    expect(normalizer.compareResponses(id(U(1), 4), id(U(2), 4), off, on)?.field).toBe('cuerpo.holdId'); // un ID que cambia de relación se detecta
  });
  it('R-B3: un campo de fecha con un valor que no es fecha, o faltante, o extra, sí es diferencia', () => {
    expect(compare(make({ at: '2026-12-08T14:00:00.000Z' }), make({ at: '2026-13-45T14:00:00.000Z' }))?.field).toBe('cuerpo.at'); // mes 13: no es fecha válida
    expect(compare(make({ at: '2026-13-45T14:00:00.000Z' }), make({ at: '2026-13-46T14:00:00.000Z' }))?.field).toBe('cuerpo.at'); // inválidas: literales
    expect(compare(make({ at: '2026-02-31T10:00:00.000Z' }), make({ at: '2026-03-03T10:00:00.000Z' }))?.field).toBe('cuerpo.at'); // 31 de febrero
    expect(compare(make({ at: '2026-12-08T14:00:00.000Z' }), make({}))?.field).toBe('cuerpo.at'); // faltante
    expect(compare(make({}), make({ at: '2026-12-08T14:00:00.000Z' }))?.field).toBe('cuerpo.at'); // extra
    expect(compare(make({ at: '2026-12-08T14:00:00.000Z' }), make({ at: null }))?.field).toBe('cuerpo.at');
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

describe('T21c exclusión de clase del campo tickets de POST /flights/v1/bookings con verificación compensatoria por caso', () => {
  const SUITE = 's.spec.ts'; const TEST = 'compra';
  const row = (order: number, method: string, path: string, status: number, body: unknown, test = TEST): Response => ({ suite: SUITE, test, order, method, path, status, headers: {}, body });
  const ticket = (status: string, n = 1) => ({ ticketId: `TKT${n}`, bookingId: 'b1', status });
  /** POST 503, POST 201 con los `tickets` indicados, lectura ajena 404 y (si se indica) lectura propia 200 con sus boletos. */
  const sequence = (posted: unknown[], read?: unknown[], test = TEST, path = '/flights/v1/bookings', extra: Record<string, unknown> = {}): Response[] => [
    row(1, 'POST', path, 503, {}, test),
    row(2, 'POST', path, 201, { bookingId: 'b1', status: 'CONFIRMED', grandTotal: 100, tickets: posted, ...extra }, test),
    row(3, 'GET', '/flights/v1/bookings/{bookingId}', 404, {}, test),
    ...(read ? [row(4, 'GET', '/flights/v1/bookings/{bookingId}', 200, { bookingId: 'b1', tickets: read }, test)] : [])
  ];
  const issued = [ticket('ISSUED')];

  it('tickets distinto (vacía contra completa) se tolera solo si la verificación compensatoria pasa, en ambos modos', () => {
    const result = normalizer.applyTicketsClass(sequence([], issued), sequence(issued, issued));
    expect(result.failure).toBeUndefined();
    expect(result.cases).toHaveLength(1); expect(result.checked).toBe(1);
    expect([...result.strip]).toEqual([1]);
    expect(compare(normalizer.stripTickets(sequence([], issued)[1]), normalizer.stripTickets(sequence(issued, issued)[1]))).toBeUndefined();
  });
  it('si falta la lectura posterior, falla con suite, prueba y ordinal', () => {
    const failure = normalizer.applyTicketsClass(sequence([]), sequence(issued)).failure;
    expect(failure?.field).toContain('no hay una lectura posterior'); expect(failure?.field).toContain('ordinal 2');
    expect(failure).toMatchObject({ suite: SUITE, test: TEST });
  });
  it('si la lectura posterior no tiene un boleto emitido, falla (también si solo falla uno de los modos)', () => {
    expect(normalizer.applyTicketsClass(sequence([], [ticket('VOIDED')]), sequence(issued, [ticket('VOIDED')])).failure?.field).toContain('no trae un boleto ISSUED');
    expect(normalizer.applyTicketsClass(sequence([], []), sequence(issued, issued)).failure?.field).toContain('apagada');
    expect(normalizer.applyTicketsClass(sequence([], issued), sequence(issued, [ticket('PENDING')])).failure?.field).toContain('encendida');
  });
  it('la lectura ajena (404) y la de otra reserva no cuentan como lectura posterior', () => {
    const other = row(3, 'GET', '/flights/v1/bookings/{bookingId}', 200, { bookingId: 'otra', tickets: [{ ...ticket('ISSUED'), bookingId: 'otra' }] });
    const off = [...sequence([], issued).slice(0, 2), other]; // solo hay una lectura, de otra reserva
    expect(normalizer.applyTicketsClass(off, sequence(issued, issued)).failure?.field).toContain('no hay una lectura posterior');
  });
  it('una diferencia en otro campo de esa misma respuesta (estado, total) sigue detectándose', () => {
    const [a, b] = [sequence(issued, issued)[1], sequence(issued, issued, TEST, '/flights/v1/bookings', { status: 'PENDING_PAYMENT', grandTotal: 999 })[1]];
    expect(compare(normalizer.stripTickets(a), normalizer.stripTickets(b))?.field).toBe('cuerpo.status');
    expect(compare(normalizer.stripTickets(a), normalizer.stripTickets({ ...a, status: 202 }))?.field).toBe('estado');
    expect(compare(normalizer.stripTickets(a), normalizer.stripTickets({ ...a, body: { ...(a.body as object), grandTotal: 101 } }))?.field).toBe('cuerpo.grandTotal');
  });
  it('la misma diferencia de tickets en POST /api/v2/vuelos/bookings (y en otras rutas) NO se tolera', () => {
    const v2 = (tickets: unknown[]) => sequence(tickets, issued, TEST, '/api/v2/vuelos/bookings')[1];
    expect(normalizer.applyTicketsClass([v2([])], [v2(issued)]).strip.size).toBe(0);
    expect(compare(normalizer.stripTickets(v2([])), normalizer.stripTickets(v2(issued)))).toBeDefined();
    const read = (tickets: unknown[]) => row(1, 'GET', '/flights/v1/bookings/{bookingId}', 200, { bookingId: 'b1', tickets });
    expect(normalizer.applyTicketsClass([read([])], [read(issued)]).strip.size).toBe(0);
  });
  it('tickets iguales no requieren verificación (aunque no haya lectura posterior) y se cuentan como evaluadas', () => {
    const result = normalizer.applyTicketsClass(sequence(issued), sequence(issued));
    expect(result.failure).toBeUndefined(); expect(result.cases).toHaveLength(0); expect(result.checked).toBe(1);
  });
  it('el ordinal se cuenta por prueba: la misma ruta en otra prueba tiene su propio ordinal', () => {
    const off = [...sequence(issued, issued), ...sequence([], issued, 'otra prueba')];
    const on = [...sequence(issued, issued), ...sequence(issued, issued, 'otra prueba')];
    const result = normalizer.applyTicketsClass(off, on);
    expect(result.cases).toEqual([expect.objectContaining({ test: 'otra prueba', ordinal: 2 })]);
  });
});

describe('audit-62 H3a-H3d: los cuatro casos sintéticos del auditor deben detectarse', () => {
  it('H3a: en items[].message (y en otro campo) `Terminal 1` contra `Terminal 2` es diferencia en ambos listados paginados; en alerts[].message no', () => {
    for (const path of ['/api/v2/vuelos/operaciones/vuelos', '/api/admin/v1/flights']) {
      const page = (message: string) => at(path, { items: [{ code: 'A', message }] });
      expect(compare(page('Terminal 1'), page('Terminal 2'))).toBeDefined();
      const other = (note: string) => at(path, { items: [{ code: 'A', gate: { note } }] });
      expect(compare(other('Puerta 1'), other('Puerta 2'))).toBeDefined();
      const alert = (message: string) => at(path, { items: [{ code: 'A', alerts: [{ message }] }] });
      expect(compare(alert('Quedan 1 asientos.'), alert('Quedan 2 asientos.'))).toBeUndefined();
    }
  });

  it('H3b: un boleto ISSUED de OTRA reserva en la lectura no cumple la verificación compensatoria (ambos modos)', () => {
    const row = (order: number, method: string, path: string, status: number, body: unknown): Response => ({ suite: 's.spec.ts', test: 'compra', order, method, path, status, headers: {}, body });
    const sequence = (posted: unknown[], read: unknown): Response[] => [
      row(1, 'POST', '/flights/v1/bookings', 201, { bookingId: 'b1', tickets: posted }),
      row(2, 'GET', '/flights/v1/bookings/{bookingId}', 200, read)
    ];
    const own = [{ bookingId: 'b1', status: 'ISSUED' }]; const foreign = [{ bookingId: 'b2', status: 'ISSUED' }];
    expect(normalizer.applyTicketsClass(sequence([], { bookingId: 'b1', tickets: own }), sequence(own, { bookingId: 'b1', tickets: own })).failure).toBeUndefined();
    const failure = normalizer.applyTicketsClass(sequence([], { bookingId: 'b1', tickets: foreign }), sequence(own, { bookingId: 'b1', tickets: foreign })).failure;
    expect(failure?.field).toContain('no trae un boleto ISSUED de la reserva');
    expect(normalizer.applyTicketsClass(sequence([], { bookingId: 'b1', tickets: own }), sequence(own, { bookingId: 'b1', tickets: foreign })).failure?.field).toContain('encendida');
    // lectura de los boletos de la reserva (`.../tickets`): el bookingId del boleto manda; sin él, el de la lectura
    const tickets = (list: unknown[], bookingId?: string) => row(2, 'GET', '/flights/v1/bookings/{bookingId}/tickets', 200, { ...(bookingId ? { bookingId } : {}), tickets: list });
    const post = row(1, 'POST', '/flights/v1/bookings', 201, { bookingId: 'b1', tickets: [] });
    expect(normalizer.applyTicketsClass([post, tickets(foreign)], [{ ...post, body: { bookingId: 'b1', tickets: own } }, tickets(foreign)]).failure).toBeDefined();
    expect(normalizer.applyTicketsClass([post, tickets([{ status: 'ISSUED' }], 'b1')], [{ ...post, body: { bookingId: 'b1', tickets: own } }, tickets([{ status: 'ISSUED' }], 'b1')]).failure).toBeUndefined();
  });

  it('H3c: `...Z.invalid` distintos son diferencia; una fecha válida completa sigue tolerándose', () => {
    const value = (at: string) => make({ at });
    expect(compare(value('2026-12-01T12:00:00Z.invalid'), value('2026-12-01T13:00:00Z.invalid'))).toBeDefined();
    expect(compare(value('2026-12-01T12:00:00Z.invalid'), value('2026-12-01T12:00:00Z.invalid'))).toBeUndefined();
    expect(compare(value('salida 2026-12-01T12:00:00Z'), value('salida 2026-12-01T13:00:00Z'))).toBeDefined(); // dentro de un texto, no se enmascara
    expect(compare(value('2026-12-01T12:00:00Z'), value('2026-12-01T13:00:00Z'))).toBeUndefined();
  });

  it('H3d: en GET /api/v2/vuelos/operaciones/vuelos, [FP1234, FP1234] contra [FP1234, FP5678] es diferencia; otros números se toleran', () => {
    const flights = (...numbers: string[]) => at('/api/v2/vuelos/operaciones/vuelos', { items: numbers.map((flightNumber) => ({ flightNumber })) });
    expect(compare(flights('FP1234', 'FP1234'), flights('FP1234', 'FP5678'))).toBeDefined();
    expect(compare(flights('FP1234', 'FP5678'), flights('FP1234', 'FP1234'))).toBeDefined();
    expect(compare(flights('FP1111', 'FP2222'), flights('FP3333', 'FP4444'))).toBeUndefined(); // otros números sorteados con la misma relación
    expect(compare(flights('FP1111', 'FP2222'), flights('FP3333', 'XX4444'))).toBeDefined();
    const admin = (...numbers: string[]) => at('/api/admin/v1/flights', { items: numbers.map((flightNumber) => ({ flightNumber })) });
    expect(compare(admin('FP1234', 'FP1234'), admin('FP1234', 'FP5678'))).toBeDefined();
  });
});

describe('alcance de las reglas: cada regla o excepción NO aplica fuera de su endpoint o campo documentado', () => {
  const body = (value: unknown, path = '/api/v2/otro', method = 'GET') => make(value, { path, method, status: 200 });
  const differs = (a: unknown, b: unknown, path?: string, method?: string) => expect(compare(body(a, path, method), body(b, path, method))).toBeDefined();
  const tolerated = (a: unknown, b: unknown, path?: string, method?: string) => expect(compare(body(a, path, method), body(b, path, method))).toBeUndefined();

  it('cabeceras: R-H1, R-H2, R-H3 y R-H5 solo en sus cabeceras', () => {
    const header = (name: string, a: string, b: string) => expect(compare(withHeader(make({ a: 1 }), name, a), withHeader(make({ a: 1 }), name, b))?.field).toBe(`cabecera ${name}`);
    header('x-date', 'Mon, 01 Dec 2026 10:00:00 GMT', 'Mon, 01 Dec 2026 10:00:09 GMT'); // R-H1 solo `date`
    header('x-etag', 'W/"1-a"', 'W/"1-b"'); // R-H2 solo `etag`
    header('x-other-id', U(1), U(2)); // R-H3 solo X-Correlation-Id y X-Request-Id
    header('content-location', `/a/${U(1)}`, `/a/${U(2)}`); // R-H5 solo `location`
    header('x-correlation-id', 'corr-a', 'corr-b'); // R-H3 solo el UUID, no el resto del valor
  });
  it('R-B2: un identificador generado solo se enmascara en sus campos', () => {
    tolerated({ pnr: 'ABC123' }, { pnr: 'XYZ789' });
    differs({ reference: 'ABC123' }, { reference: 'XYZ789' });
    differs({ pnr: 1 }, { pnr: 2 }); // solo cadenas
  });
  it('R-B3: solo un valor que ES una fecha completa; en un texto, con prefijo o sufijo, o inválida, no', () => {
    tolerated({ at: '2026-12-01T12:00:00Z' }, { at: '2026-12-01T13:30:00Z' });
    differs({ at: 'hasta 2026-12-01T12:00:00Z' }, { at: 'hasta 2026-12-01T13:30:00Z' });
    differs({ at: '2026-12-01T12:00:00Z.invalid' }, { at: '2026-12-01T13:00:00Z.invalid' });
    differs({ at: '2026-13-01T12:00:00Z' }, { at: '2026-13-01T13:00:00Z' });
  });
  it('R-B4: ttl solo como número y solo en sus campos', () => {
    tolerated({ ttl: 100 }, { ttl: 900 });
    differs({ duration: 100 }, { duration: 900 });
    differs({ ttl: '100' }, { ttl: '900' });
  });
  it('R-B5: solo `evt-vue-<n>`', () => {
    tolerated({ id: 'evt-vue-1' }, { id: 'evt-vue-9' });
    differs({ id: 'evt-other-1' }, { id: 'evt-other-9' });
  });
  it('R-B6: FPnnnn solo se renombra (nunca es constante) fuera de POST /api/v2/vuelos/bookings → flightNumber, en cualquier versión de la API', () => {
    const segments = (first: string, second: string) => ({ itineraries: [{ segments: [{ flightNumber: first }, { flightNumber: second }] }] });
    for (const [path, method] of [['/api/v2/vuelos/bookings/{bookingId}', 'GET'], ['/api/v2/vuelos/bookings', 'GET'], ['/flights/v1/bookings', 'POST'], ['/flights/v1/search', 'POST'], ['/api/v2/vuelos/operaciones/vuelos', 'GET']]) {
      differs(segments('FP1111', 'FP1111'), segments('FP1111', 'FP2222'), path, method);
    }
    tolerated(segments('FP1111', 'FP1111'), segments('FP1111', 'FP2222'), '/api/v2/vuelos/bookings', 'POST'); // la excepción documentada
  });
  it('R-B6 (campos sorteados): constantes solo en sus campos', () => {
    tolerated({ origin: 'ABC' }, { origin: 'XYZ' });
    differs({ note: 'ABC' }, { note: 'XYZ' });
  });
  it('R-B7: solo `seatNumber`', () => { tolerated({ seatNumber: '1A' }, { seatNumber: '1B' }); differs({ seat: '1A' }, { seat: '1B' }); });
  it('R-B8: solo esos campos y solo si son numéricos', () => { tolerated({ uptime_seconds: 1 }, { uptime_seconds: 99 }); differs({ count: 1 }, { count: 99 }); differs({ uptime_seconds: '1' }, { uptime_seconds: '99' }); });
  it('R-B9: el material de la llave solo en el JWKS', () => {
    tolerated({ keys: [{ kid: 'a', n: 'x' }] }, { keys: [{ kid: 'b', n: 'y' }] }, '/api/v2/.well-known/jwks.json');
    differs({ keys: [{ kid: 'a', n: 'x' }] }, { keys: [{ kid: 'b', n: 'y' }] }, '/api/v2/otro');
    differs({ keys: [{ kid: 'a', e: 'AQAB' }] }, { keys: [{ kid: 'a', e: 'AQAC' }] }, '/api/v2/.well-known/jwks.json'); // otro campo del mismo endpoint
  });
  it('R-O1: el orden solo se ignora en las listas de su endpoint; otra clave o endpoint, no', () => {
    tolerated({ fares: ['a', 'b'] }, { fares: ['b', 'a'] }, '/flights/v1/admin/fares');
    differs({ other: ['a', 'b'] }, { other: ['b', 'a'] }, '/flights/v1/admin/fares'); // otra clave del mismo endpoint
    differs({ fares: ['a', 'b'] }, { fares: ['b', 'a'] }, '/flights/v1/admin/fares', 'POST'); // otro método
    differs({ fares: ['a', 'b'] }, { fares: ['b', 'a'] }, '/api/v2/otro');
  });
  it('R-O2: números por tipo solo dentro de `items` de los dos listados; en R-O1 de otros endpoints y en otro lugar, no', () => {
    tolerated({ items: [{ n: 1 }] }, { items: [{ n: 2 }] }, '/api/admin/v1/flights');
    differs({ total: 1, items: [] }, { total: 2, items: [] }, '/api/admin/v1/flights'); // fuera de items
    differs({ passengers: [{ age: 1 }] }, { passengers: [{ age: 2 }] }, '/api/v2/vuelos/bookings', 'POST'); // R-O1 sin R-O2
    differs({ items: [{ n: 1 }] }, { items: [{ n: 2 }] }, '/api/v2/otro');
  });
  it('X-2: solo el campo tickets de POST /flights/v1/bookings (ya cubierto arriba); un campo distinto de la misma respuesta no se excluye', () => {
    const post = (extra: Record<string, unknown>) => ({ suite: 's', test: 't', order: 1, method: 'POST', path: '/flights/v1/bookings', status: 201, headers: {}, body: { bookingId: 'b1', tickets: [], ...extra } });
    expect(compare(normalizer.stripTickets(post({ grandTotal: 1 })), normalizer.stripTickets(post({ grandTotal: 2 })))?.field).toBe('cuerpo.grandTotal');
  });

  it('el alcance de cada regla en el código coincide con la tabla del ADR-F12d1-06', () => {
    const adr = readFileSync(join(__dirname, '..', '..', 'docs', 'dev', 'adr', 'ADR-F12d1-06-paridad-real-de-respuestas.md'), 'utf8').split('\n');
    const tokens = (rule: string, contains: string): string[] => {
      const rows = adr.filter((line) => line.startsWith(`| ${rule} |`) && line.includes(contains));
      expect(rows).toHaveLength(1);
      return [...rows[0].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    };
    const norm = (names: string[]) => [...new Set(names.map((name) => name.replace(/_/g, '').toLowerCase()))].sort();
    const scopes = normalizer.RULE_SCOPES as unknown as Record<string, string[]>;
    expect(norm(tokens('R-B2', '`pnr`'))).toEqual(norm(scopes['R-B2']));
    expect(norm(tokens('R-B4', '`ttl`'))).toEqual(norm(scopes['R-B4']));
    expect(norm(tokens('R-B6', '`origin`'))).toEqual(norm(scopes['R-B6']));
    expect(norm(tokens('R-B7', '`seatNumber`'))).toEqual(norm(scopes['R-B7']));
    expect(norm(tokens('R-B8', '`uptime_seconds`'))).toEqual(norm(scopes['R-B8']));
    const jwks = normalizer.RULE_SCOPES['R-B9'];
    expect(tokens('R-B9', 'jwks').sort()).toEqual([...jwks.endpoints, ...jwks.fields].sort());
    const headerRows: Record<string, string[]> = {};
    for (const { id, name } of normalizer.RULE_SCOPES.headers) headerRows[id] = [...(headerRows[id] ?? []), name];
    expect(tokens('R-H1', 'valor').map((name) => name.toLowerCase())).toEqual(headerRows['R-H1']);
    expect(tokens('R-H2', 'valor').map((name) => name.toLowerCase())).toEqual(headerRows['R-H2']);
    expect(tokens('R-H3', 'UUID').map((name) => name.toLowerCase())).toEqual(headerRows['R-H3']);
    expect(tokens('R-H5', 'UUID').map((name) => name.toLowerCase())).toEqual(headerRows['R-H5']);
    for (const id of normalizer.RULES) expect(adr.some((line) => line.startsWith(`| ${id} |`))).toBe(true);
  });
});
