import { randomUUID } from 'node:crypto';
import { badGateway, classifyGatewayStatus, fromGatewayFailure, gatewayTimeout, gatewayUnavailable, safeInvalidParams, WAKING_GATEWAY_STATUSES } from '../domain/errors';
import { fieldsFromInvalidParams } from '../domain/fields';
import { isValidTracestate, isValidTraceparent } from '../domain/correlation';
import { GatewayBadResponseError, GatewayNetworkError, type Clock, type GatewayPort, type GatewayResponse, type RequestContext, type Telemetry } from './ports';

const V2 = '/api/v2/vuelos';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/**
 * LISTA CERRADA de rutas del Gateway que el BFF puede llamar (diseño §2.6). No hay reenvío comodín: cualquier otra ruta es un error de programación
 * y se rechaza antes de salir. Aquí no puede aparecer nada de administración, operaciones ni promociones (una prueba lo comprueba).
 */
export const ALLOWED_GATEWAY_ROUTES: ReadonlyArray<{ method: 'GET' | 'POST' | 'PUT' | 'DELETE'; pattern: RegExp }> = [
  { method: 'POST', pattern: new RegExp(`^${V2}/search$`) },
  { method: 'GET', pattern: new RegExp(`^${V2}/flights/[A-Z0-9]{2,3}\\d{1,4}/status$`) },
  { method: 'GET', pattern: new RegExp(`^${V2}/health$`) },
  // M2 (la compra): mapa de asientos, retención (hold) y reserva. El `holdId` es un UUID; el `offerId`, un identificador opaco.
  { method: 'GET', pattern: new RegExp(`^${V2}/offers/[A-Za-z0-9._:%-]{1,160}/seatmap$`) },
  { method: 'POST', pattern: new RegExp(`^${V2}/offers/hold$`) },
  { method: 'GET', pattern: new RegExp(`^${V2}/offers/hold/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, 'i') },
  { method: 'DELETE', pattern: new RegExp(`^${V2}/offers/hold/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, 'i') },
  { method: 'POST', pattern: new RegExp(`^${V2}/bookings$`) },
  // M3 (mis reservas, postventa, check-in y pases): todas por `bookingId` (UUID); el Gateway filtra por dueño con el token (404 si no es suyo).
  { method: 'GET', pattern: new RegExp(`^${V2}/bookings$`) },
  { method: 'GET', pattern: new RegExp(`^${V2}/bookings/${UUID}$`, 'i') },
  { method: 'GET', pattern: new RegExp(`^${V2}/bookings/${UUID}/(?:baggage-options|cancellation-quote|boarding-passes)$`, 'i') },
  { method: 'POST', pattern: new RegExp(`^${V2}/bookings/${UUID}/(?:baggage|date-change/search|date-change|cancel|check-in)$`, 'i') },
  { method: 'PUT', pattern: new RegExp(`^${V2}/bookings/${UUID}/seats$`, 'i') }
];

/** `writeTimeoutMs`: plazo de las escrituras (E08–E11); sin él, el de las lecturas. Una escritura cortada a mitad deja la compra en duda: el plazo debe ser mayor que lo que tarda el Gateway y menor que el de Cloud Run (120 s). */
export interface GatewayPolicy { timeoutMs: number; coldTimeoutMs: number; coldAfterMs: number; writeTimeoutMs?: number }
export interface GatewayCall { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string; query?: Record<string, string | undefined>; body?: unknown; auth?: boolean; idempotencyKey?: string; /** Estados que NO son falla: el conjunto EXACTO de éxitos de esa operación en el Gateway (H3.3); sin él, cualquier 2xx. */ accept?: readonly number[]; /** Forma que debe tener el cuerpo de un 2xx; si no, 502 (nunca un 200 con datos incompletos, H3.2). */ validate?: (body: unknown) => boolean }

/**
 * Cliente del Gateway con la política de arranques en frío (diseño §2.8). Guarda en memoria `lastGatewayOkAt`:
 * si no hubo éxito en `coldAfterMs` (o la instancia acaba de arrancar) el Gateway se trata como «posiblemente frío».
 *  - Lecturas: esperan hasta `coldTimeoutMs`; si se agota, 503 `GATEWAY_UNAVAILABLE` con `warming: true`.
 *  - Operaciones con efectos: primero despiertan el Gateway (`GET /health`) y solo entonces envían la operación; si el despertar falla, no se envía nada.
 *  - El BFF NO reintenta nada (evita la amplificación app × BFF × Gateway).
 */
export class GatewayClient {
  private lastOkAt: number | null = null;
  constructor(private readonly gateway: GatewayPort, private readonly policy: GatewayPolicy, private readonly clock: Clock, private readonly telemetry: Telemetry) {}

  possiblyCold(): boolean { return this.lastOkAt === null || this.clock.now() - this.lastOkAt > this.policy.coldAfterMs; }
  /** Para las pruebas y el diagnóstico (nunca se expone con datos de usuario). */
  get lastGatewayOkAt(): number | null { return this.lastOkAt; }

  private headers(ctx: RequestContext, call: GatewayCall): Record<string, string> {
    const headers: Record<string, string> = { 'X-Correlation-Id': ctx.correlationId, 'X-Request-Id': randomUUID() };
    if (call.auth && ctx.token) headers.Authorization = `Bearer ${ctx.token}`;
    if (ctx.fingerprint) headers['X-Device-Fingerprint'] = ctx.fingerprint;
    if (call.idempotencyKey) headers['Idempotency-Key'] = call.idempotencyKey;
    // Propagación de la traza (F12d): solo se reenvía lo que cumple el formato; el BFF no inventa un traceparent.
    if (isValidTraceparent(ctx.traceparent)) {
      headers.traceparent = ctx.traceparent;
      if (isValidTracestate(ctx.tracestate)) headers.tracestate = ctx.tracestate;
    }
    return headers;
  }

  private async send(ctx: RequestContext, call: GatewayCall, timeoutMs: number, warmingOnFailure: boolean): Promise<GatewayResponse> {
    if (!ALLOWED_GATEWAY_ROUTES.some((route) => route.method === call.method && route.pattern.test(call.path))) throw new Error('Ruta del Gateway no permitida');
    const span = this.telemetry.startSpan('gateway.call', { 'http.method': call.method, 'gateway.timeout_ms': timeoutMs });
    ctx.gatewayCalls += 1;
    try {
      const response = await this.gateway.send({ method: call.method, path: call.path, ...(call.query ? { query: call.query } : {}), headers: this.headers(ctx, call), ...(call.body !== undefined ? { body: call.body } : {}), timeoutMs });
      span.setAttribute('http.status_code', response.status);
      // Cualquier respuesta que no sea de arranque o caída demuestra que el Gateway está despierto (un 4xx también).
      // El `/health` responde 503 CON cuerpo JSON cuando un nodo interno está DOWN: eso también prueba que el Gateway está despierto (el 503 de Render al arrancar no trae JSON).
      const isHealth = call.path === `${V2}/health`;
      if ((response.status < 500 && response.status !== 408) || (isHealth && response.status === 503 && typeof response.body === 'object' && response.body !== null)) this.lastOkAt = this.clock.now();
      return response;
    } catch (error) {
      if (error instanceof GatewayNetworkError) { this.telemetry.recordError(error); throw warmingOnFailure ? gatewayUnavailable(true) : error.timedOut ? gatewayTimeout() : gatewayUnavailable(false); }
      if (error instanceof GatewayBadResponseError) { this.telemetry.recordError(error); throw badGateway(); }
      throw error;
    } finally { span.end(); }
  }

  private failure(response: GatewayResponse, ctx: RequestContext, warming: boolean): never {
    const passengers = ctx.passengerIds ?? [];
    const params = typeof response.body === 'object' && response.body !== null ? safeInvalidParams((response.body as { invalidParams?: unknown }).invalidParams) : [];
    const error = fromGatewayFailure({ status: response.status, body: response.body, retryAfter: response.retryAfter, invalidBody: response.invalidBody }, fieldsFromInvalidParams(params, passengers));
    // Con el Gateway posiblemente frío, 408/502/503/504 es «despertando», no un error (excepción de la traducción cerrada, §2.8).
    if (warming && WAKING_GATEWAY_STATUSES.has(response.status)) throw gatewayUnavailable(true);
    throw error;
  }

  private accepted(call: GatewayCall, status: number): boolean { return call.accept ? call.accept.includes(status) : classifyGatewayStatus(status) === 'success'; }
  private checkBody(call: GatewayCall, response: GatewayResponse): void {
    if (call.validate && classifyGatewayStatus(response.status) === 'success' && !call.validate(response.body)) throw badGateway();
  }

  /** Lectura (sin efectos). */
  async read(ctx: RequestContext, call: GatewayCall): Promise<GatewayResponse> {
    const cold = this.possiblyCold();
    const response = await this.send(ctx, call, cold ? this.policy.coldTimeoutMs : this.policy.timeoutMs, cold);
    const accepted = this.accepted(call, response.status);
    if (!accepted || (response.invalidBody && response.status !== 204)) this.failure(response, ctx, cold);
    this.checkBody(call, response);
    return response;
  }

  /** Operación con efectos: despierta primero; si no despierta, no envía nada (seguro de reintentar). Sin reintento automático. */
  async effect(ctx: RequestContext, call: GatewayCall): Promise<GatewayResponse> {
    if (this.possiblyCold()) {
      await this.send(ctx, { method: 'GET', path: `${V2}/health`, accept: [200, 503] }, this.policy.coldTimeoutMs, true);
      if (this.possiblyCold()) throw gatewayUnavailable(true); // no despertó: no se envía nada
    }
    const response = await this.send(ctx, call, this.policy.writeTimeoutMs ?? this.policy.timeoutMs, false);
    const accepted = this.accepted(call, response.status);
    if (!accepted || (response.invalidBody && response.status !== 204)) this.failure(response, ctx, false);
    this.checkBody(call, response);
    return response;
  }

  /** E01 `?deep=1`: despierta el Gateway (hasta `deepTimeoutMs`) y dice cómo está. Nunca falla: un Gateway que no responde es `WARMING`. */
  async deepHealth(ctx: RequestContext, deepTimeoutMs: number): Promise<'UP' | 'WARMING'> {
    try {
      await this.send(ctx, { method: 'GET', path: `${V2}/health` }, deepTimeoutMs, true);
      // El health responde 503 con cuerpo cuando un nodo está DOWN: el Gateway está despierto, aunque degradado.
      return this.lastOkAt !== null && !this.possiblyCold() ? 'UP' : 'WARMING';
    } catch { return 'WARMING'; }
  }
}
