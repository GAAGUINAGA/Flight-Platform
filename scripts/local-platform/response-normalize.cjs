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
// Anclada (audit-62 H3c): solo se enmascara si TODO el valor es una fecha-hora ISO 8601; un prefijo válido dentro de un texto más largo no cuenta.
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/;

// R-B2: campos con identificadores que el servidor genera al crear (no son UUID); se renombran por orden.
const GENERATED_ID_FIELDS = new Set(['pnr', 'bookingId', 'booking_id', 'holdId', 'hold_id', 'quoteId', 'quote_id', 'ticketNumber', 'ticket_number', 'eTicketNumber', 'couponNumber', 'confirmationCode', 'refundId', 'owner', 'nextCursor', 'cursor']);
// R-B4: duraciones restantes (ttl) que dependen del reloj.
const TTL_FIELDS = new Set(['ttl', 'ttlSeconds', 'ttl_seconds', 'expiresIn', 'expires_in', 'remainingSeconds', 'remaining_seconds', 'secondsRemaining']);
// R-B6: códigos que las suites sortean (rutas aleatorias `randomRoute`, matrículas `T<uuid>`).
const RANDOM_FIXTURE_FIELDS = new Set(['origin', 'destination', 'departureIata', 'arrivalIata', 'iataCode', 'departureIataCode', 'arrivalIataCode', 'aircraft', 'aircraftId', 'aircraftCode']);
// R-B9: material de la llave RSA que la suite genera en cada corrida (`generateKeyPairSync`); solo el módulo/huella del JWKS, no `kty/alg/use/e`.
const KEY_MATERIAL_FIELDS = new Map([['GET /api/v2/.well-known/jwks.json', new Set(['n', 'kid', 'x5t', 'x5t#S256'])]]);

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
  return { constant: false, flightsOrdered: false, local: new Map(), reset: () => seen.clear(), name(kind, value) { if (this.constant && kind === 'flight' && this.flightsOrdered) { if (!this.local.has(value)) this.local.set(value, this.local.size + 1); return `<flight#${this.local.get(value)}>`; } if (this.constant) return `<${kind}>`; const key = `${kind}:${value}`; if (!seen.has(key)) seen.set(key, seen.size + 1); return `<${kind}#${seen.get(key)}>`; } };
}

// R-B6 (excepción acotada, ADR-F12d1-06): en `POST /api/v2/vuelos/bookings`, campo `flightNumber`, la prueba web-channel a veces reutiliza un vuelo
// existente en lugar de crear uno nuevo, aun apagada contra apagada (medido con --baseline: <flight#249> ↔ <flight#116>). Solo ahí el número de vuelo
// es constante; en cualquier otro endpoint o campo un número de vuelo distinto SÍ es diferencia. Debe coincidir con la tabla R-B6 del ADR.
const FLIGHT_CONSTANT_FIELDS = [{ endpoint: 'POST /api/v2/vuelos/bookings', field: 'flightNumber' }];

/** Fecha ISO 8601 con calendario válido (mes 1-12, día del mes, hora 0-23…); `Date.parse` rechaza las que no lo son. */
function validDate(text) {
  const value = Date.parse(text);
  if (Number.isNaN(value)) return false;
  const [year, month, day] = text.slice(0, 10).split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day)); // 2026-02-31 → 2026-03-03: `Date.parse` lo acepta en algunos motores, aquí no
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

function maskText(text, ctx) {
  let result = text;
  result = result.replace(UUID, (m) => { hit(ctx.stats, 'R-B1'); return ctx.renamer.name('uuid', m.toLowerCase()); });
  result = result.replace(CLIENT_PREFIX, (m) => { hit(ctx.stats, 'R-B1'); return ctx.renamer.name('client', m); });
  result = result.replace(EVENT_SEQ, (m) => { hit(ctx.stats, 'R-B5'); return ctx.renamer.name('event', m); });
  // R-B6: los números de vuelo los sortean las suites: se renombran por orden (conservan relaciones). Solo en FLIGHT_CONSTANT_FIELDS son constantes.
  result = result.replace(FLIGHT_NUMBER, (m) => { hit(ctx.stats, 'R-B6'); return ctx.flightConstant ? '<flight>' : ctx.renamer.name('flight', m); });
  // R-B3: `<datetime>` SIN número y solo si es una fecha ISO 8601 válida (un valor que no lo es queda literal y la diferencia se ve). Las horas no se
  // numeran: el sorteo de minutos de las suites hace que una hora coincida por azar con otra ya vista (#521 frente a #256) y desfasaba la numeración.
  if (ISO_DATETIME.test(result) && validDate(result)) { hit(ctx.stats, 'R-B3'); return '<datetime>'; }
  return result;
}

// R-O1: listas cuyo ORDEN varía por naturaleza aun sin telemetría (medido con --baseline, apagada contra apagada): desempate por UUID aleatorio
// en listados por fecha sobre toda la base, y reparto de asientos/pasajeros. Se comparan como MULTICONJUNTO: se ordenan por su JSON canónico y se
// comparan uno a uno, SIN alterar sus valores (ni números ni cadenas; solo los IDs generados de R-B1/R-B2/R-B3). La cantidad de elementos y la forma
// de cada uno se siguen comparando (también `tickets`: un boleto de menos o de más es diferencia). ESTA constante es la única lista de endpoints y
// debe coincidir con las tablas R-O1 y R-O2 de ADR-F12d1-06 (lo verifica response-normalize.spec.ts).
// R-O2 (`numbers: true`): en esos dos listados paginados el desempate aleatorio cambia QUÉ vuelos caen en cada página aun apagada contra apagada
// (medido con --baseline: capacidades 8 ↔ 2). SOLO los valores numéricos de `items` se comparan por tipo; las cadenas se comparan literales.
const UNORDERED_LISTS = [
  { endpoint: 'GET /api/admin/v1/flights', keys: ['items'], numbers: true },
  { endpoint: 'GET /api/v2/vuelos/operaciones/vuelos', keys: ['items'], numbers: true },
  { endpoint: 'POST /api/v2/vuelos/bookings', keys: ['passengers', 'tickets'] },
  { endpoint: 'POST /flights/v1/bookings/{bookingId}/date-change', keys: ['tickets'] },
  { endpoint: 'GET /flights/v1/bookings/{bookingId}', keys: ['passengers', 'tickets'] },
  { endpoint: 'GET /flights/v1/bookings/{bookingId}/tickets', keys: ['tickets'] },
  { endpoint: 'GET /flights/v1/admin/fares', keys: ['fares'] },
  { endpoint: 'GET /api/v2/vuelos/bookings/{bookingId}', keys: ['passengers', 'tickets'] }
];
const UNORDERED_ARRAYS = new Map(UNORDERED_LISTS.map((item) => [item.endpoint, { keys: new Set(item.keys), numbers: item.numbers === true }]));
// R-B7: el asiento concreto lo elige el servidor entre iguales (1A/1B); se compara que exista, no cuál.
const CONSTANT_FIELDS = new Set(['seatNumber']);
// R-B8: tiempo de actividad del proceso (depende del reloj).
const CONSTANT_NUMBER_FIELDS = new Set(['uptime_seconds', 'latencia_ms', 'latency_ms', 'latencyMs']);

function normalizeBody(value, ctx, key = '', parent = '') {
  const unordered = ctx.endpoint ? UNORDERED_ARRAYS.get(ctx.endpoint) : undefined;
  if (Array.isArray(value) && unordered?.keys.has(key) && !ctx.renamer.constant) {
    hit(ctx.stats, 'R-O1'); ctx.renamer.constant = true; ctx.maskNumbers = unordered.numbers;
    // Pasada 1 (clave de orden): IDs y números de vuelo constantes, estadísticas descartadas. Pasada 2: los elementos YA ordenados se normalizan con los
    // números de vuelo renombrados por orden (audit-62 H3d): [FP1234, FP1234] y [FP1234, FP5678] dan nombres distintos; solo FLIGHT_CONSTANT_FIELDS es constante.
    const scratch = { ...ctx, stats: createStats() };
    const ordered = value.map((item) => [JSON.stringify(normalizeBody(item, scratch, key, parent)), item]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map((pair) => pair[1]);
    // La numeración es LOCAL a la lista (reinicia en cada respuesta): en estos listados cae en cada página un conjunto distinto de vuelos, así que un
    // número global por aparición en la suite desfasaría (medido: <flight#161> ↔ <flight#17>); lo que se compara es la relación dentro de la lista.
    ctx.renamer.local = new Map(); ctx.renamer.flightsOrdered = true;
    const items = ordered.map((item) => normalizeBody(item, ctx, key, parent));
    ctx.renamer.flightsOrdered = false; ctx.renamer.constant = false; ctx.maskNumbers = false; return items;
  }
  if (typeof value === 'number' && ctx.maskNumbers) { hit(ctx.stats, 'R-O2'); return '<number>'; }
  if (typeof value === 'number' && CONSTANT_NUMBER_FIELDS.has(key)) { hit(ctx.stats, 'R-B8'); return `<${key}>`; }
  if (Array.isArray(value)) return value.map((item) => normalizeBody(item, ctx, key, parent));
  if (typeof value === 'string' && ctx.endpoint && KEY_MATERIAL_FIELDS.get(ctx.endpoint)?.has(key)) { hit(ctx.stats, 'R-B9'); return '<key-material>'; }
  if (typeof value === 'string' && CONSTANT_FIELDS.has(key)) { hit(ctx.stats, 'R-B7'); return `<${key}>`; }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, normalizeBody(inner, ctx, name, key)]));
  if (typeof value === 'string' && ctx.endpoint && FLIGHT_CONSTANT_FIELDS.some((item) => item.endpoint === ctx.endpoint && item.field === key)) return maskText(value, { ...ctx, flightConstant: true });
  // R-O2 (alertas): SOLO `alerts[].message` dentro de `items` (audit-62 H3a: `items[].message` u otro campo se comparan literales). Lleva el conteo de
  // asientos de ESE vuelo («Quedan 2 asientos…»), que cambia con el vuelo que cae en la página.
  if (typeof value === 'string' && ctx.maskNumbers && key === 'message' && parent === 'alerts') { hit(ctx.stats, 'R-O2'); return maskText(value, ctx).replace(/\d+/g, '<number>'); }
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

/** Normaliza una respuesta capturada. `content-length` no se enmascara: se valida contra el cuerpo crudo en `compareResponses`. */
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

/** `Content-Length` debe ser la longitud en bytes del cuerpo crudo de ESA respuesta (en HEAD, 204 y 304 no aplica). */
function contentLengthProblem(response) {
  const declared = response.headers['content-length'];
  if (declared === undefined || response.method === 'HEAD' || response.status === 204 || response.status === 304) return undefined;
  if (typeof response.bodyBytes !== 'number') return 'la captura no trae bodyBytes';
  return String(response.bodyBytes) === String(declared) ? undefined : `content-length ${declared} ≠ ${response.bodyBytes} bytes del cuerpo`;
}

/**
 * Compara respuesta por respuesta (apagada vs encendida) con un renombrador por lado. Devuelve el PRIMER diff legible o undefined.
 * `Content-Length` no se enmascara ni se tolera: en CADA modo debe coincidir con los bytes del cuerpo crudo de esa respuesta, y los cuerpos ya
 * normalizados se comparan entre modos (audit-61 H3; sustituye a la antigua R-H4).
 */
function compareResponses(off, on, ctxOff, ctxOn) {
  const where = (field, a, b) => ({ suite: off.suite, test: off.test, order: off.order, request: `${off.method} ${off.path}`, field, off: a, on: b });
  if (off.method !== on.method || off.path !== on.path) return where('petición', `${off.method} ${off.path}`, `${on.method} ${on.path}`);
  if (off.status !== on.status) return where('estado', off.status, on.status);
  const offNames = Object.keys(off.headers).sort(); const onNames = Object.keys(on.headers).sort();
  if (offNames.join('|') !== onNames.join('|')) return where('cabeceras (nombres)', offNames.filter((n) => !onNames.includes(n)).map((n) => `-${n}`).concat(onNames.filter((n) => !offNames.includes(n)).map((n) => `+${n}`)), 'conjunto distinto');
  const lengthOff = contentLengthProblem(off); const lengthOn = contentLengthProblem(on);
  if (lengthOff || lengthOn) return where('content-length contra el cuerpo', lengthOff ?? 'ok', lengthOn ?? 'ok');
  const a = normalizeResponse(off, ctxOff); const b = normalizeResponse(on, ctxOn);
  const bodyDiff = firstDifference(a.body, b.body);
  for (const name of offNames) {
    if (name !== 'content-length' && a.headers[name] !== b.headers[name]) return where(`cabecera ${name}`, a.headers[name], b.headers[name]);
  }
  if (bodyDiff) return where(`cuerpo${bodyDiff.path}`, bodyDiff.off, bodyDiff.on);
  return undefined;
}

// ── Exclusión de CLASE del campo `tickets` de POST /flights/v1/bookings (audit-61 H3, T21c; ADR-F12d1-06) ───────────────────────────────────────
// La emisión del boleto es asíncrona a la respuesta del POST v1: el cuerpo del propio POST depende de esa carrera y cuál respuesta cae varía entre
// corridas (apagada contra apagada, sin telemetría: #64, #148 y #208, en tres pruebas distintas). Por eso se excluye, en CADA respuesta
// `POST /flights/v1/bookings`, SOLO el campo `tickets` del cuerpo; estado, cabeceras y el resto del cuerpo se comparan normal. No aplica a ninguna otra
// ruta ni campo, ni a v2. Compensación obligatoria por caso (cuando `tickets` difiere entre modos), en AMBOS modos y dentro de la misma prueba: tras
// esa respuesta debe haber una lectura 200 de esa reserva (GET de la reserva o de sus boletos) con al menos un boleto `ISSUED`; si no la hay, o no lo
// muestra, el comparador falla con suite, prueba y ordinal. No hay excepción para boletos anulados: en las pruebas afectadas la primera lectura
// posterior, previa al cambio o la cancelación, muestra el boleto emitido.
const TICKETS_CLASS = { id: 'X-2', method: 'POST', path: '/flights/v1/bookings', field: 'tickets' };
const BOOKING_READS = new Set(['/flights/v1/bookings/{bookingId}', '/flights/v1/bookings/{bookingId}/tickets']);

const isTicketsClass = (response) => response.method === TICKETS_CLASS.method && response.path === TICKETS_CLASS.path && response.body && Array.isArray(response.body[TICKETS_CLASS.field]);

/** Copia de la respuesta sin el campo de la clase (solo para las respuestas de la clase). */
function stripTickets(response) {
  if (!isTicketsClass(response)) return response;
  const { [TICKETS_CLASS.field]: removed, ...rest } = response.body; void removed;
  return { ...response, body: rest };
}

/** Ordinal (1, 2, …) de cada respuesta entre las de su misma suite + prueba + método + ruta; `responses` ya viene en orden de inicio. */
function ordinals(responses) {
  const counts = new Map();
  return responses.map((response) => { const key = [response.suite, response.test, response.method, response.path].join('|'); const next = (counts.get(key) ?? 0) + 1; counts.set(key, next); return next; });
}

/** La siguiente lectura 200 de la reserva (GET de la reserva o de sus boletos, de la misma prueba) debe traer al menos un boleto ISSUED. */
function issuedAfter(responses, index) {
  const target = responses[index]; const bookingId = target.body && target.body.bookingId;
  if (typeof bookingId !== 'string') return 'la respuesta afectada no trae bookingId';
  for (let next = index + 1; next < responses.length; next += 1) {
    const read = responses[next];
    if (read.suite !== target.suite || read.test !== target.test) break;
    if (read.method !== 'GET' || read.status !== 200 || !BOOKING_READS.has(read.path) || !read.body) continue;
    const tickets = Array.isArray(read.body.tickets) ? read.body.tickets : [];
    // El boleto es de ESTA reserva si su bookingId (o, sin él, el de la lectura) es el de la reserva del POST, comparado antes de enmascarar (audit-62 H3b).
    const own = tickets.filter((ticket) => (ticket.bookingId ?? read.body.bookingId) === bookingId);
    if (read.body.bookingId !== bookingId && own.length === 0) continue; // lectura ajena (404, ya descartada por el estado) o de otra reserva
    return own.some((ticket) => ticket.status === 'ISSUED') ? undefined : `la lectura #${read.order} (${read.method} ${read.path}) no trae un boleto ISSUED de la reserva`;
  }
  return 'no hay una lectura posterior de la reserva (GET de la reserva o de sus boletos) capturada en la misma prueba';
}

/**
 * Aplica la exclusión de clase a un par de capturas ya ordenadas (apagada y encendida). Devuelve: `strip` (índices cuyo `tickets` no se compara),
 * `cases` (las respuestas donde `tickets` difiere, con su verificación compensatoria), `checked` (respuestas de la clase evaluadas) y, si la
 * verificación de algún caso falla, `failure` con suite, prueba y ordinal.
 */
function applyTicketsClass(off, on) {
  const strip = new Set(); const cases = []; let checked = 0;
  const ordOff = ordinals(off);
  for (let index = 0; index < off.length && index < on.length; index += 1) {
    if (!isTicketsClass(off[index]) && !isTicketsClass(on[index])) continue;
    if (off[index].method !== on[index].method || off[index].path !== on[index].path) continue; // lo detecta la comparación normal
    strip.add(index); checked += 1;
    const side = (response) => normalizeBody(response.body ? response.body[TICKETS_CLASS.field] : undefined, { stats: createStats(), renamer: createRenamer(), endpoint: `${response.method} ${response.path}` }, TICKETS_CLASS.field);
    if (!firstDifference(side(off[index]), side(on[index]))) continue; // iguales: nada que compensar
    const where = { suite: off[index].suite, test: off[index].test, ordinal: ordOff[index], orderOff: off[index].order, orderOn: on[index].order };
    for (const [mode, responses] of [['apagada', off], ['encendida', on]]) {
      const problem = issuedAfter(responses, index);
      if (problem) return { strip, cases, checked, failure: { suite: where.suite, test: where.test, order: where.orderOff, request: `${TICKETS_CLASS.method} ${TICKETS_CLASS.path}`, field: `exclusión ${TICKETS_CLASS.id} (tickets, ordinal ${where.ordinal}): verificación compensatoria (${mode}): ${problem}` } };
    }
    cases.push({ ...where, request: `${TICKETS_CLASS.method} ${TICKETS_CLASS.path}` });
  }
  return { strip, cases, checked };
}

// Alcance (campos y endpoints) de cada regla del cuerpo y de cabeceras, para que response-normalize.spec.ts lo compare con las tablas del ADR-06.
const RULE_SCOPES = {
  'R-B2': [...GENERATED_ID_FIELDS], 'R-B4': [...TTL_FIELDS], 'R-B6': [...RANDOM_FIXTURE_FIELDS], 'R-B7': [...CONSTANT_FIELDS], 'R-B8': [...CONSTANT_NUMBER_FIELDS],
  'R-B9': { endpoints: [...KEY_MATERIAL_FIELDS.keys()], fields: [...KEY_MATERIAL_FIELDS.values()].flatMap((set) => [...set]) },
  headers: HEADER_VALUE_RULES.map((rule) => ({ id: rule.id, name: rule.name }))
};

module.exports = {
  RULE_SCOPES, applyTicketsClass, stripTickets, TICKETS_CLASS, normalizeResponse, compareResponses, forbiddenHeaders, firstDifference, createStats, createRenamer, UNORDERED_LISTS, RULES: ['R-H1', 'R-H2', 'R-H3', 'R-H5', 'R-B1', 'R-B2', 'R-B3', 'R-B4', 'R-B5', 'R-B6', 'R-B7', 'R-B8', 'R-B9', 'R-O1', 'R-O2'], FLIGHT_CONSTANT_FIELDS };
