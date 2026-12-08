/**
 * Errores públicos del BFF (diseño §2.4). Sin dependencias de Nest ni de infraestructura.
 * El BFF NUNCA reenvía el cuerpo del Gateway: construye un error con `category`, `code` y un mensaje de su catálogo (español, sin valores del usuario).
 */
export type ErrorCategory = 'VALIDATION' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'GONE' | 'UNPROCESSABLE' | 'RATE_LIMITED' | 'UNAVAILABLE' | 'INTERNAL';

export const REASONS = ['REQUIRED', 'INVALID_FORMAT', 'OUT_OF_RANGE', 'AGE_NOT_ALLOWED_FOR_TYPE', 'DUPLICATED', 'INCONSISTENT'] as const;
export type Reason = (typeof REASONS)[number];
export interface InvalidParam { name: string; reason?: string }
/** Un campo con error, sin pérdida de pasajero ni de control de la interfaz (diseño §2.4). */
export interface FieldError { path: string; passengerIndex: number | null; passengerId: string | null; field: string; uiField: string; itemIndex: number | null; reason: Reason | null; message?: string }

/** `violation`: motivo interno (ruta del campo o regla de identidad, nunca un valor) que va solo al registro; no sale hacia la app. */
export interface PublicErrorInit { code: string; category: ErrorCategory; httpStatus: number; retryAfterSeconds?: number | null; fields?: FieldError[]; warming?: boolean; violation?: string }

export class PublicError extends Error {
  readonly code: string; readonly category: ErrorCategory; readonly httpStatus: number; readonly retryAfterSeconds: number | null; readonly fields: FieldError[]; readonly warming: boolean; readonly violation?: string;
  constructor(init: PublicErrorInit, message = messageFor(init.code, init.category)) {
    super(message); this.name = 'PublicError'; this.code = init.code; this.category = init.category; this.httpStatus = init.httpStatus;
    this.retryAfterSeconds = init.retryAfterSeconds === undefined || init.retryAfterSeconds === null ? null : Math.min(RETRY_AFTER_MAX, Math.max(RETRY_AFTER_MIN, Math.floor(init.retryAfterSeconds))); this.fields = init.fields ?? []; this.warming = init.warming ?? false; if (init.violation !== undefined) this.violation = init.violation;
  }
  /** Solo la indisponibilidad y el límite de ritmo se pueden reintentar (diseño §2.4). */
  get retryable(): boolean { return this.category === 'UNAVAILABLE' || this.category === 'RATE_LIMITED'; }
}

const MESSAGES: Record<string, string> = {
  VALIDATION_FAILED: 'Revisa los datos ingresados.',
  UNAUTHENTICATED: 'Inicia sesión para continuar.',
  FORBIDDEN: 'No tienes permiso para esta acción.',
  NOT_FOUND: 'No encontramos lo que buscas.',
  RATE_LIMIT_EXCEEDED: 'Hiciste demasiadas solicitudes. Espera un momento e inténtalo de nuevo.',
  IDEMPOTENCY_KEY_REUSED: 'Esta operación ya se está procesando o se envió con otros datos.',
  INTERNAL_ERROR: 'Ocurrió un error inesperado. Inténtalo de nuevo.',
  PROVIDER_UNAVAILABLE: 'El servicio no está disponible por ahora. Inténtalo en unos segundos.',
  GATEWAY_UNAVAILABLE: 'No pudimos comunicarnos con el servicio. Inténtalo en unos segundos.',
  OFFER_NO_LONGER_AVAILABLE: 'Esa oferta ya no está disponible. Realiza una nueva búsqueda.',
  FLIGHT_STATUS_NOT_AVAILABLE: 'No hay estado disponible para ese vuelo.',
  WEB_ACTIVE_BOOKINGS_LIMIT: 'Alcanzaste el número máximo de reservas activas de tu cuenta.',
  WEB_PASSENGERS_PER_DAY_LIMIT: 'Alcanzaste el número máximo de pasajeros que tu cuenta puede reservar por día.',
  EMAIL_NOT_VERIFIED: 'Confirma tu correo electrónico para continuar.',
  WEB_PAYMENTS_DISABLED: 'La venta en línea no está disponible por ahora.',
  HOLD_EXPIRED: 'El tiempo para completar la compra venció. Realiza una nueva búsqueda.',
  HOLD_ALREADY_CONSUMED: 'Esa selección ya se convirtió en una reserva.',
  SEAT_TAKEN: 'Ese asiento acaba de ser ocupado. Elige otro.',
  SEAT_CABIN_MISMATCH: 'Ese asiento no pertenece a la cabina elegida.',
  SEAT_NOT_ALLOWED: 'Ese asiento no se puede asignar a este pasajero. Escribe otro.',
  INFANT_SEAT_NOT_ALLOWED: 'Los infantes no ocupan asiento.',
  INFANT_WITHOUT_ADULT: 'Cada infante debe viajar con un adulto.',
  PASSENGER_COUNT_MISMATCH: 'La cantidad de pasajeros no coincide con la selección.',
  DOCUMENT_EXPIRED: 'El documento de uno de los pasajeros está vencido.',
  PASSPORT_REQUIRED_INTERNATIONAL: 'Los vuelos internacionales requieren pasaporte.',
  PAYMENT_REFERENCE_INVALID: 'La referencia de pago no es válida.',
  PAYMENT_NOT_AUTHORIZED: 'El pago no fue autorizado.',
  AMOUNT_MISMATCH: 'El monto del pago no coincide con el total.',
  PNR_CREATION_FAILED: 'No pudimos crear la reserva. Inténtalo de nuevo.',
  BOOKING_NOT_CONFIRMED: 'La reserva todavía no está confirmada.',
  TICKET_ISSUANCE_FAILED: 'No pudimos emitir los boletos. Reintenta la emisión.',
  TICKET_ALREADY_ISSUED: 'Los boletos ya fueron emitidos.',
  BAGGAGE_LIMIT_EXCEEDED: 'Superaste el máximo de maletas permitido.',
  FARE_NOT_CHANGEABLE: 'Esta tarifa no permite cambios.',
  CHANGE_OFFER_EXPIRED: 'La oferta de cambio venció. Búscala de nuevo.',
  QUOTE_EXPIRED: 'La cotización venció. Solicítala de nuevo.',
  ALREADY_CANCELLED: 'La reserva ya está cancelada.',
  BOOKING_NOT_CANCELLABLE: 'La reserva no se puede cancelar en su estado actual.',
  CUTOFF_PASSED: 'Ya pasó el plazo para esta operación.',
  CHECK_IN_NOT_AVAILABLE: 'El check-in no está disponible todavía.',
  CHECK_IN_FAILED: 'No pudimos completar el check-in.',
  BOARDING_PASS_NOT_AVAILABLE: 'El pase de abordar aún no está disponible.',
  FLIGHT_ALREADY_DEPARTED: 'El vuelo ya salió.',
  FLIGHT_CANCELLED: 'El vuelo fue cancelado.',
  UNKNOWN_GATEWAY_ERROR: 'No pudimos completar la operación.',
  PAYLOAD_TOO_LARGE: 'La petición es demasiado grande.',
  UNSUPPORTED_MEDIA_TYPE: 'La petición debe ser JSON.',
  MALFORMED_REQUEST: 'La petición no es válida.',
  GATEWAY_TIMEOUT: 'El servicio tardó demasiado en responder. Inténtalo en unos segundos.',
  BAD_GATEWAY: 'El servicio respondió algo inesperado. Inténtalo en unos segundos.'
};
export function messageFor(code: string, category: ErrorCategory): string {
  return MESSAGES[code] ?? (category === 'INTERNAL' ? MESSAGES.INTERNAL_ERROR : category === 'UNAVAILABLE' ? MESSAGES.PROVIDER_UNAVAILABLE : MESSAGES.UNKNOWN_GATEWAY_ERROR);
}
export const knownCodes = (): string[] => Object.keys(MESSAGES);

/** La categoría se decide PRIMERO por el estado HTTP y luego por el código (un guardia heredado responde VALIDATION_FAILED con 401/403). */
export function categoryFor(httpStatus: number, code: string | undefined): ErrorCategory {
  if (httpStatus === 400) return 'VALIDATION';
  if (httpStatus === 401) return 'UNAUTHENTICATED';
  if (httpStatus === 403) return 'FORBIDDEN';
  if (httpStatus === 404) return 'NOT_FOUND';
  if (httpStatus === 409) return 'CONFLICT';
  if (httpStatus === 410) return 'GONE';
  if (httpStatus === 422) return 'UNPROCESSABLE';
  if (httpStatus === 429) return 'RATE_LIMITED';
  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) return 'UNAVAILABLE';
  if (httpStatus >= 500) return 'INTERNAL';
  if (code === 'RATE_LIMIT_EXCEEDED') return 'RATE_LIMITED';
  return 'INTERNAL';
}

const SAFE_NAME = /^[A-Za-z0-9_.[\]-]{1,100}$/;
export function safeInvalidParams(value: unknown): InvalidParam[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { name, reason } = entry as { name?: unknown; reason?: unknown };
    if (typeof name !== 'string' || !SAFE_NAME.test(name)) return [];
    return [{ name, ...(typeof reason === 'string' ? { reason } : {}) }];
  });
}

/** Lista CERRADA de los `ProblemDetails.type` del canal WEB del Gateway; coincidencia exacta con la URL completa. Nunca se reenvía el `type`. */
const WEB_CHANNEL_CODES: ReadonlyMap<string, string> = new Map([
  ['https://flight-platform.dev/problems/web-active-bookings-limit', 'WEB_ACTIVE_BOOKINGS_LIMIT'],
  ['https://flight-platform.dev/problems/web-passengers-per-day-limit', 'WEB_PASSENGERS_PER_DAY_LIMIT'],
  ['https://flight-platform.dev/problems/email-not-verified', 'EMAIL_NOT_VERIFIED'],
  ['https://flight-platform.dev/problems/web-payments-disabled', 'WEB_PAYMENTS_DISABLED']
]);

/**
 * TRADUCCIÓN CERRADA de los estados del Gateway (decisión del humano, auditoría MOVIL #3): NINGÚN estado del Gateway se reenvía tal cual; la app no depende de su semántica interna
 * y el contrato no crece con cada código nuevo. Esta tabla es la única y la usan todas las operaciones que llaman al Gateway.
 *   - 2xx (200–299): respuesta correcta (lo acepta cada operación; un 2xx que la operación no espera cae en 502).
 *   - 400, 401, 403, 404, 409, 410, 413, 422, 429: tienen significado para la app; se conservan, con el código del catálogo.
 *   - 408 y 504 (y el plazo agotado del propio BFF)  → 504 GATEWAY_TIMEOUT.
 *   - 503 (y no poder conectar)                      → 503 GATEWAY_UNAVAILABLE.
 *   - cualquier otro (1xx, 3xx, otros 4xx, 500, 501, 502, otros 5xx…) → 502 BAD_GATEWAY, sin cuerpo ni detalle del Gateway.
 * Excepción declarada (diseño §2.8): con el Gateway posiblemente FRÍO, 408/502/503/504, el plazo agotado y no poder conectar se responden como 503 con `warming` (una espera, no un error).
 */
export const PRESERVED_GATEWAY_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 409, 410, 413, 422, 429]);
export const WAKING_GATEWAY_STATUSES: ReadonlySet<number> = new Set([408, 502, 503, 504]);
export type GatewayStatusClass = 'success' | 'preserved' | 'timeout' | 'unavailable' | 'bad-gateway';
export function classifyGatewayStatus(status: number): GatewayStatusClass {
  if (status >= 200 && status < 300) return 'success';
  if (PRESERVED_GATEWAY_STATUSES.has(status)) return 'preserved';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 503) return 'unavailable';
  return 'bad-gateway';
}

/** Rango de `retryAfterSeconds` en el contrato (auditoría MOVIL #5, H4.4): 1 a 3600 s. */
export const RETRY_AFTER_MIN = 1;
export const RETRY_AFTER_MAX = 3600;
const clampRetry = (seconds: number): number => Math.min(RETRY_AFTER_MAX, Math.max(RETRY_AFTER_MIN, Math.floor(seconds)));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HTTP_DATE = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
/** Fecha HTTP (IMF-fixdate, RFC 9110 §5.6.7) estricta: formato exacto, día de la semana coherente con la fecha y valores del calendario válidos. `NaN` si no lo es. */
function parseHttpDate(text: string): number {
  const m = HTTP_DATE.exec(text); if (!m) return Number.NaN;
  const [day, year, hour, minute, second] = [Number(m[2]), Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7])]; const month = MONTHS.indexOf(m[3]);
  if (hour > 23 || minute > 59 || second > 59) return Number.NaN;
  const at = Date.UTC(year, month, day, hour, minute, second); const check = new Date(at);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month || check.getUTCDate() !== day || DAYS[check.getUTCDay()] !== m[1]) return Number.NaN;
  return at;
}
/**
 * `Retry-After` del Gateway es un dato externo (RFC 9110 §10.2.3: un entero no negativo de segundos o una fecha HTTP). Solo se acepta eso:
 *  - número entero de segundos (cualquier tamaño) → limitado a 1..3600;
 *  - fecha HTTP válida → segundos hasta ella desde ahora, limitados a 1..3600 (una fecha pasada vale 1);
 *  - cualquier otra cosa (texto, negativo, decimal, fecha mal formada como `Mon, 42`, vacío) → `null`. Nunca se inventa un valor ni se usa el tope por error (auditoría MOVIL #6, H6.5).
 */
export function parseRetryAfter(value: string | null | undefined, nowMs: number = Date.now()): number | null {
  if (value === undefined || value === null) return null;
  const text = value.trim();
  if (/^\d+$/.test(text)) { const seconds = Number(text); return clampRetry(Number.isFinite(seconds) ? seconds : RETRY_AFTER_MAX); }
  const at = parseHttpDate(text);
  return Number.isFinite(at) ? clampRetry((at - nowMs) / 1000) : null;
}

export interface GatewayFailure { status: number; body?: unknown; retryAfter?: string | null; invalidBody?: boolean }
/** Traduce una respuesta de error del Gateway (ProblemDetails v2) a un error público. `fields` los arma `fieldsFromInvalidParams` (fields.ts). */
export function fromGatewayFailure(failure: GatewayFailure, fields: FieldError[] = []): PublicError {
  const klass = classifyGatewayStatus(failure.status);
  if (klass === 'timeout') return gatewayTimeout();
  if (klass === 'unavailable') return gatewayUnavailable();
  if (klass !== 'preserved') return badGateway(); // sin reenviar el cuerpo ni el detalle del Gateway
  const problem = typeof failure.body === 'object' && failure.body !== null ? failure.body as { code?: unknown; type?: unknown } : {};
  const webCode = failure.invalidBody || typeof problem.type !== 'string' ? undefined : WEB_CHANNEL_CODES.get(problem.type);
  const rawCode = webCode ?? (typeof problem.code === 'string' ? problem.code : undefined);
  const category = categoryFor(failure.status, rawCode);
  let code = rawCode ?? (category === 'UNAUTHENTICATED' ? 'UNAUTHENTICATED' : category === 'UNAVAILABLE' ? 'PROVIDER_UNAVAILABLE' : category === 'INTERNAL' ? 'INTERNAL_ERROR' : category === 'NOT_FOUND' ? 'NOT_FOUND' : 'UNKNOWN_GATEWAY_ERROR');
  if (webCode) code = webCode;
  else if (code === 'UNAUTHORIZED' || category === 'UNAUTHENTICATED') code = 'UNAUTHENTICATED';
  else if (category === 'FORBIDDEN') code = 'FORBIDDEN';
  else if (!(code in MESSAGES) || failure.invalidBody) code = category === 'INTERNAL' ? 'INTERNAL_ERROR' : category === 'UNAVAILABLE' ? 'PROVIDER_UNAVAILABLE' : 'UNKNOWN_GATEWAY_ERROR';
  return new PublicError({ code, category, httpStatus: failure.status, retryAfterSeconds: parseRetryAfter(failure.retryAfter), fields });
}

export const validationFailed = (fields: FieldError[] = []): PublicError => new PublicError({ code: 'VALIDATION_FAILED', category: 'VALIDATION', httpStatus: 400, fields });
export const unauthenticated = (): PublicError => new PublicError({ code: 'UNAUTHENTICATED', category: 'UNAUTHENTICATED', httpStatus: 401 });
export const rateLimited = (retryAfterSeconds: number): PublicError => new PublicError({ code: 'RATE_LIMIT_EXCEEDED', category: 'RATE_LIMITED', httpStatus: 429, retryAfterSeconds });
export const gatewayUnavailable = (warming = false): PublicError => new PublicError({ code: 'GATEWAY_UNAVAILABLE', category: 'UNAVAILABLE', httpStatus: 503, retryAfterSeconds: warming ? 5 : null, warming });
export const gatewayTimeout = (): PublicError => new PublicError({ code: 'GATEWAY_TIMEOUT', category: 'UNAVAILABLE', httpStatus: 504 });
/** `violation` (opcional) es el motivo interno para el registro: la ruta de un campo o una regla de identidad, nunca un valor. */
export const badGateway = (violation?: string): PublicError => new PublicError({ code: 'BAD_GATEWAY', category: 'UNAVAILABLE', httpStatus: 502, ...(violation === undefined ? {} : { violation }) });
export const notFound = (): PublicError => new PublicError({ code: 'NOT_FOUND', category: 'NOT_FOUND', httpStatus: 404 });
