// Normalización con LISTA CERRADA y comparador de respuestas (F12d1, audit-60 H2, TEL-I4; ADR-F12d1-06).
// Solo se enmascara lo que cambia entre corridas por naturaleza (IDs generados, datos que las suites sortean, relojes). Cada regla tiene un id
// que cita el ADR. Los valores enmascarados se RENOMBRAN por orden de primera aparición dentro de una suite (`<uuid#1>`, `<uuid#2>`...): dos
// corridas equivalentes producen los mismos nombres, y una respuesta que repita, omita o cambie de lugar un valor produce nombres distintos,
// de modo que la máscara conserva las relaciones de igualdad. Prohibido enmascarar o descartar cabeceras por nombre de forma general: el
// CONJUNTO de nombres de cabeceras se compara completo y sin máscara; de los VALORES solo se enmascaran los de la lista cerrada (R-H*).

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// Los clientes de prueba se llaman `t-<8 hex>-<3 hex>` (UUID truncado) y forman el owner `<clientId>~<X-User-Id>`.
const CLIENT_PREFIX = /\bt-[0-9a-f]{8}-[0-9a-f]{3,4}\b/g;
const FLIGHT_NUMBER = /\bFP\d{4}\b/g;
const EVENT_SEQ = /\bevt-vue-\d+\b/g;
const ISO_DATETIME = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?\b/g;

// R-B2: campos con identificadores que el servidor genera al crear (no son UUID); se renombran por orden.
const GENERATED_ID_FIELDS = new Set(['pnr', 'bookingId', 'booking_id', 'holdId', 'hold_id', 'quoteId', 'quote_id', 'ticketNumber', 'ticket_number', 'eTicketNumber', 'couponNumber', 'confirmationCode', 'refundId', 'owner', 'nextCursor', 'cursor']);
// R-B4: duraciones restantes (ttl) que dependen del reloj.
const TTL_FIELDS = new Set(['ttl', 'ttlSeconds', 'ttl_seconds', 'expiresIn', 'expires_in', 'remainingSeconds', 'remaining_seconds', 'secondsRemaining']);
// R-B6: códigos que las suites sortean (rutas aleatorias `randomRoute`, matrículas `T<uuid>`).
const RANDOM_FIXTURE_FIELDS = new Set(['origin', 'destination', 'departureIata', 'arrivalIata', 'iataCode', 'departureIataCode', 'arrivalIataCode', 'aircraft', 'aircraftId', 'aircraftCode']);
// R-O3: la emisión de tickets no es síncrona con la respuesta de crear la reserva: en la prueba de cancelación (PLT-I5 / E) la lista `tickets`
// llega vacía o con 1 elemento según la carrera, también apagada contra apagada (medido con --baseline). Solo ese campo de ese endpoint.
// R-B9: material de la llave RSA que la suite genera en cada corrida (`generateKeyPairSync`); solo el módulo/huella del JWKS, no `kty/alg/use/e`.
const KEY_MATERIAL_FIELDS = new Map([['GET /api/v2/.well-known/jwks.json', new Set(['n', 'kid', 'x5t', 'x5t#S256'])]]);
const RACY_FIELDS = new Map([['POST /flights/v1/bookings', new Set(['tickets'])]]);

// R-H1: la fecha HTTP cambia siempre. R-H2: ETag (hash del cuerpo con IDs distintos). R-H3/R-H5: UUID generados en X-Correlation-Id, X-Request-Id y Location.
const HEADER_VALUE_RULES = [
  { id: 'R-H1', name: 'date', mask: () => '<http-date>' },
  { id: 'R-H2', name: 'etag', mask: () => '<etag>' },
  { id: 'R-H3', name: 'x-correlation-id', uuidOnly: true },
  { id: 'R-H3', name: 'x-request-id', uuidOnly: true },
  { id: 'R-H5', name: 'location', uuidOnly: true }
];

function createStats() { return new Map(); }
function hit(stats, id) { stats.set(id, (stats.get(id) ?? 0) + 1); }

/** Renombrador por orden de primera aparición; se reinicia en cada suite. */
function createRenamer() {
  const seen = new Map();
  return { constant: false, reset: () => seen.clear(), name(kind, value) { if (this.constant) return `<${kind}>`; const key = `${kind}:${value}`; if (!seen.has(key)) seen.set(key, seen.size + 1); return `<${kind}#${seen.get(key)}>`; } };
}

function maskText(text, ctx) {
  let result = text;
  result = result.replace(UUID, (m) => { hit(ctx.stats, 'R-B1'); return ctx.renamer.name('uuid', m.toLowerCase()); });
  result = result.replace(CLIENT_PREFIX, (m) => { hit(ctx.stats, 'R-B1'); return ctx.renamer.name('client', m); });
  result = result.replace(EVENT_SEQ, (m) => { hit(ctx.stats, 'R-B5'); return ctx.renamer.name('event', m); });
  result = result.replace(FLIGHT_NUMBER, (m) => { hit(ctx.stats, 'R-B6'); return ctx.renamer.name('flight', m); });
  result = result.replace(ISO_DATETIME, (m) => { hit(ctx.stats, 'R-B3'); return ctx.renamer.name('datetime', m); });
  if (ctx.maskNumbers) result = result.replace(/\d+/g, () => { hit(ctx.stats, 'R-O2'); return '<n>'; });
  return result;
}

// R-O1: listas cuyo ORDEN varía por naturaleza aun sin telemetría (medido con --baseline, apagada contra apagada): desempate por UUID aleatorio
// en listados por fecha sobre toda la base, y reparto de asientos/pasajeros. Se comparan como multiconjunto (orden canónico) y con tokens sin numerar.
// R-O2: en esos dos listados paginados el desempate aleatorio cambia QUÉ vuelos caen en cada página; en `items` los números (capacidades y
// conteos por estado) se enmascaran (`numbers`) y se sigue comparando claves, tipos y cadenas.
const UNORDERED_ARRAYS = new Map([
  ['GET /api/admin/v1/flights', { keys: new Set(['items']), numbers: true }],
  ['GET /api/v2/vuelos/operaciones/vuelos', { keys: new Set(['items']), numbers: true }],
  ['POST /api/v2/vuelos/bookings', { keys: new Set(['passengers', 'tickets']), numbers: false }],
  ['POST /api/v2/vuelos/bookings/{bookingId}/date-change', { keys: new Set(['tickets']), numbers: false }],
  ['POST /flights/v1/bookings/{bookingId}/date-change', { keys: new Set(['tickets']), numbers: false }],
  ['POST /flights/v1/bookings', { keys: new Set(['passengers', 'tickets']), numbers: false }],
  ['GET /flights/v1/bookings/{bookingId}', { keys: new Set(['passengers', 'tickets']), numbers: false }],
  ['GET /flights/v1/bookings/{bookingId}/tickets', { keys: new Set(['tickets']), numbers: false }],
  ['GET /flights/v1/admin/fares', { keys: new Set(['fares']), numbers: false }],
  ['GET /api/v2/vuelos/bookings/{bookingId}', { keys: new Set(['passengers', 'tickets']), numbers: false }]
]);
// R-B7: el asiento concreto lo elige el servidor entre iguales (1A/1B); se compara que exista, no cuál.
const CONSTANT_FIELDS = new Set(['seatNumber']);
// R-B8: tiempo de actividad del proceso (depende del reloj).
const CONSTANT_NUMBER_FIELDS = new Set(['uptime_seconds', 'latencia_ms', 'latency_ms', 'latencyMs']);

function normalizeBody(value, ctx, key = '') {
  if (ctx.endpoint && RACY_FIELDS.get(ctx.endpoint)?.has(key) && Array.isArray(value)) { hit(ctx.stats, 'R-O3'); return '<racy-list>'; }
  const unordered = ctx.endpoint ? UNORDERED_ARRAYS.get(ctx.endpoint) : undefined;
  if (Array.isArray(value) && unordered?.keys.has(key) && !ctx.renamer.constant) {
    hit(ctx.stats, 'R-O1'); ctx.renamer.constant = true; ctx.maskNumbers = unordered.numbers;
    const items = value.map((item) => normalizeBody(item, ctx, key)).map((item) => [JSON.stringify(item), item]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map((pair) => pair[1]);
    ctx.renamer.constant = false; ctx.maskNumbers = false; return items;
  }
  if (typeof value === 'number' && ctx.maskNumbers) { hit(ctx.stats, 'R-O2'); return '<n>'; }
  if (typeof value === 'number' && CONSTANT_NUMBER_FIELDS.has(key)) { hit(ctx.stats, 'R-B8'); return `<${key}>`; }
  if (Array.isArray(value)) return value.map((item) => normalizeBody(item, ctx, key));
  if (typeof value === 'string' && ctx.endpoint && KEY_MATERIAL_FIELDS.get(ctx.endpoint)?.has(key)) { hit(ctx.stats, 'R-B9'); return '<key-material>'; }
  if (typeof value === 'string' && CONSTANT_FIELDS.has(key)) { hit(ctx.stats, 'R-B7'); return `<${key}>`; }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, normalizeBody(inner, ctx, name)]));
  if (typeof value === 'string') {
    if (GENERATED_ID_FIELDS.has(key)) { hit(ctx.stats, 'R-B2'); return ctx.renamer.name(key, value); }
    // Constante (sin numerar): el sorteo repite valores de un conjunto pequeño y la numeración depende de cuántos sorteos hubo antes.
    if (RANDOM_FIXTURE_FIELDS.has(key) && /^[A-Za-z0-9]{3,24}$/.test(value)) { hit(ctx.stats, 'R-B6'); return `<${key}>`; }
    return maskText(value, ctx);
  }
  if (typeof value === 'number' && TTL_FIELDS.has(key)) { hit(ctx.stats, 'R-B4'); return '<ttl>'; }
  return value;
}

function normalizeHeaders(headers, ctx) {
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    const rule = HEADER_VALUE_RULES.find((item) => item.name === name);
    if (!rule) { result[name] = value; continue; }
    const masked = rule.uuidOnly ? String(value).replace(UUID, (m) => ctx.renamer.name('uuid', m.toLowerCase())) : rule.mask(String(value));
    if (masked !== value) hit(ctx.stats, rule.id);
    result[name] = masked;
  }
  return result;
}

/** Normaliza una respuesta capturada. `content-length` se resuelve en la comparación (R-H4), no aquí. */
function normalizeResponse(response, ctx) {
  return { ...response, headers: normalizeHeaders(response.headers, ctx), body: normalizeBody(response.body, { ...ctx, endpoint: `${response.method} ${response.path}` }) };
}

const FORBIDDEN_HEADER = /^(traceparent|tracestate|traceresponse|server-timing|baggage|x-fp-.*)$/i;
/** Cabeceras de traza que nunca deben aparecer en una respuesta (REGLA A / diseño §4.3). */
function forbiddenHeaders(response) { return Object.keys(response.headers).filter((name) => FORBIDDEN_HEADER.test(name)); }

function firstDifference(left, right, path = '') {
  if (Object.is(left, right)) return undefined;
  if (typeof left !== typeof right || left === null || right === null || typeof left !== 'object') return { path: path || '(raíz)', off: left, on: right };
  if (Array.isArray(left) !== Array.isArray(right)) return { path, off: left, on: right };
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])];
  for (const key of keys) {
    if (!(key in left)) return { path: `${path}.${key}`, off: undefined, on: right[key] };
    if (!(key in right)) return { path: `${path}.${key}`, off: left[key], on: undefined };
    const inner = firstDifference(left[key], right[key], `${path}.${key}`);
    if (inner) return inner;
  }
  return undefined;
}

/**
 * Compara respuesta por respuesta (apagada vs encendida) con un renombrador por lado. Devuelve el PRIMER diff legible o undefined.
 * R-H4: `content-length` solo puede diferir cuando el cuerpo normalizado es igual (el crudo cambió únicamente por un valor enmascarado).
 */
function compareResponses(off, on, ctxOff, ctxOn) {
  const where = (field, a, b) => ({ suite: off.suite, test: off.test, order: off.order, request: `${off.method} ${off.path}`, field, off: a, on: b });
  if (off.method !== on.method || off.path !== on.path) return where('petición', `${off.method} ${off.path}`, `${on.method} ${on.path}`);
  if (off.status !== on.status) return where('estado', off.status, on.status);
  const offNames = Object.keys(off.headers).sort(); const onNames = Object.keys(on.headers).sort();
  if (offNames.join('|') !== onNames.join('|')) return where('cabeceras (nombres)', offNames.filter((n) => !onNames.includes(n)).map((n) => `-${n}`).concat(onNames.filter((n) => !offNames.includes(n)).map((n) => `+${n}`)), 'conjunto distinto');
  const a = normalizeResponse(off, ctxOff); const b = normalizeResponse(on, ctxOn);
  const bodyDiff = firstDifference(a.body, b.body);
  for (const name of offNames) {
    if (name !== 'content-length' && a.headers[name] !== b.headers[name]) return where(`cabecera ${name}`, a.headers[name], b.headers[name]);
  }
  if (bodyDiff) return where(`cuerpo${bodyDiff.path}`, bodyDiff.off, bodyDiff.on);
  if (a.headers['content-length'] !== b.headers['content-length']) hit(ctxOff.stats, 'R-H4'); // cuerpo normalizado igual: solo cambió un valor enmascarado
  return undefined;
}

module.exports = { normalizeResponse, compareResponses, forbiddenHeaders, firstDifference, createStats, createRenamer, RULES: ['R-H1', 'R-H2', 'R-H3', 'R-H4', 'R-H5', 'R-B1', 'R-B2', 'R-B3', 'R-B4', 'R-B5', 'R-B6', 'R-B7', 'R-B8', 'R-B9', 'R-O1', 'R-O2', 'R-O3'] };
