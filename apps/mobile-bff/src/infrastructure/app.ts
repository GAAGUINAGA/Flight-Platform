import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Inject, Module, Param, Post, Put, Query, Req, Res, type DynamicModule, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { BookingsService } from '../application/bookings-service';
import { GatewayClient } from '../application/gateway-client';
import { MobileService } from '../application/mobile-service';
import type { Clock, RequestContext, Telemetry, TokenVerifier } from '../application/ports';
import { isSafeCorrelationId, isSafeFingerprint, isValidTraceparent, isValidTracestate, spanIdOf, traceIdOf } from '../domain/correlation';
import { badGateway, PublicError, rateLimited, unauthenticated } from '../domain/errors';
import type { BffConfig } from './config';
import { contractValidator } from './contract-validator';
import type { Logger } from './logger';
import type { RateLimiter } from './rate-limiter';

export interface AppDeps { config: BffConfig; service: MobileService; bookings: BookingsService; gateway: GatewayClient; verifier: TokenVerifier; logger: Logger; limiter: RateLimiter; telemetry: Telemetry; clock: Clock }
const DEPS = Symbol('MOBILE_BFF_DEPS');
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** Cuerpo de error único para la app (diseño §2.4). Nunca incluye el cuerpo del Gateway, el `type` interno ni valores enviados. */
export const errorBody = (error: PublicError, correlationId: string): Record<string, unknown> => ({
  error: {
    code: error.code, category: error.category, message: error.message, retryable: error.retryable, retryAfterSeconds: error.retryAfterSeconds, correlationId,
    ...(error.warming ? { warming: true } : {}), fields: error.fields
  }
});

/** Cuerpos que ya pasaron por el validador: `res.json` solo acepta estos (guardia de salida, auditoría MOVIL #6). */
const VALIDATED = new WeakSet<object>();
const emit = (res: Response, status: number, body: object): void => { VALIDATED.add(body); res.status(status).json(body); };

/**
 * Guardia de salida: ninguna respuesta JSON sale sin haber pasado por el validador. Cualquier cuerpo que no venga de `reply` o `send` (un `res.json` directo que alguien agregue mañana)
 * se reemplaza por el 502 `BAD_GATEWAY` y queda registrado como `unvalidated-output`.
 */
export function guardOutput(res: Response): void {
  const original = res.json.bind(res);
  res.json = ((body?: unknown) => {
    if (typeof body === 'object' && body !== null && VALIDATED.has(body)) return original(body);
    res.locals.contractViolation = 'unvalidated-output'; res.locals.errorCode = 'BAD_GATEWAY'; res.removeHeader('Retry-After');
    const replacement = errorBody(badGateway(), res.locals.correlationId as string);
    // El 502 de reemplazo también se valida (backlog heredado de M1): contra el esquema de la operación y `ErrorEnvelope`. Si ni así cumpliera, sale sin cuerpo antes que un cuerpo sin validar.
    const violation = errorViolation(res, 502, replacement);
    res.status(502);
    if (violation) { res.locals.contractViolation = violation; return res.end(); }
    VALIDATED.add(replacement); return original(replacement);
  }) as Response['json'];
}

/**
 * Validación de salida (MOVIL #5): el éxito se valida contra el esquema de su operación y estado ANTES de enviarse; si no cumple, 502 BAD_GATEWAY sin detalle
 * y el campo que falló (solo su ruta) queda en el registro de la petición.
 */
function reply(res: Response, status: number, body: object): void {
  const operation = res.locals.operation as string | undefined;
  const violation = operation ? contractValidator.check(operation, status, body) : null;
  if (violation) throw badGateway(violation);
  emit(res, status, body);
}

type Limit = 'public' | 'auth' | 'validate';
interface Scope { ctx: RequestContext }

@Controller('mobile/v1')
export class MobileController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  /** Contexto de la petición: identificadores validados, límite de ritmo y (si se pide) token verificado. */
  private async begin(req: Request, res: Response, options: { auth: boolean; limit: Limit; operation: string }): Promise<Scope> {
    const { config, limiter, verifier } = this.deps;
    const ctx: RequestContext = {
      correlationId: res.locals.correlationId as string, requestId: res.locals.requestId as string, gatewayCalls: 0,
      ...(isValidTraceparent(req.header('traceparent')) ? { traceparent: req.header('traceparent') } : {}),
      ...(isValidTraceparent(req.header('traceparent')) && isValidTracestate(req.header('tracestate')) ? { tracestate: req.header('tracestate') } : {}),
      ...(isSafeFingerprint(req.header('x-device-fingerprint')) ? { fingerprint: req.header('x-device-fingerprint') } : {})
    };
    res.locals.ctx = ctx; res.locals.operation = options.operation;
    const ip = `fp:${ctx.fingerprint ?? '-'}|ip:${req.ip ?? '-'}`;
    if (options.auth) {
      const header = req.header('authorization'); const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
      const viewer = token ? await verifier.verify(token) : undefined;
      // Un token ausente o inválido también cuenta contra el límite por huella + IP (un token falso no evita el límite).
      if (!viewer) { const wait = limiter.hit(ip, config.rateLimitPublicPerMin); if (wait > 0) throw rateLimited(wait); throw unauthenticated(); }
      ctx.token = token; ctx.viewer = viewer; res.locals.owner = hashOf(viewer.userId);
      const wait = options.limit === 'validate' ? limiter.hit(`val:${viewer.userId}`, config.rateLimitValidatePerMin) : limiter.hit(`sub:${viewer.userId}`, config.rateLimitAuthPerMin);
      if (wait > 0) throw rateLimited(wait);
    } else {
      const wait = limiter.hit(ip, config.rateLimitPublicPerMin); if (wait > 0) throw rateLimited(wait);
    }
    return { ctx };
  }

  @Get('health')
  async health(@Req() req: Request, @Res() res: Response, @Query('deep') deep?: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: false, limit: 'public', operation: 'GET /mobile/v1/health' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.service.health(ctx, deep === '1'));
  }

  @Get('config')
  async config(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.begin(req, res, { auth: false, limit: 'public', operation: 'GET /mobile/v1/config' });
    res.setHeader('Cache-Control', 'public, max-age=300'); reply(res, 200, this.deps.service.publicConfig());
  }

  @Get('airports')
  async airports(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.begin(req, res, { auth: false, limit: 'public', operation: 'GET /mobile/v1/airports' });
    res.setHeader('Cache-Control', 'public, max-age=3600'); reply(res, 200, this.deps.service.airports());
  }

  @Post('flights/search')
  @HttpCode(200)
  async search(@Req() req: Request, @Res() res: Response, @Body() body: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: false, limit: 'public', operation: 'POST /mobile/v1/flights/search' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.service.search(ctx, body));
  }

  @Get('flights/:flightNumber/status')
  async flightStatus(@Req() req: Request, @Res() res: Response, @Param('flightNumber') flightNumber: string, @Query('date') date?: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: false, limit: 'public', operation: 'GET /mobile/v1/flights/:flightNumber/status' });
    const view = await this.deps.service.flightStatus(ctx, flightNumber, date);
    res.setHeader('Cache-Control', 'public, max-age=30'); reply(res, 200, view);
  }

  @Get('me')
  async me(@Req() req: Request, @Res() res: Response): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'GET /mobile/v1/me' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, this.deps.service.me(ctx));
  }

  @Get('offers/:offerId/seatmaps')
  async seatMaps(@Req() req: Request, @Res() res: Response, @Param('offerId') offerId: string, @Query('segmentIds') segmentIds?: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: false, limit: 'public', operation: 'GET /mobile/v1/offers/:offerId/seatmaps' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.service.seatMaps(ctx, offerId, segmentIds));
  }

  @Post('holds')
  @HttpCode(200)
  async createHold(@Req() req: Request, @Res() res: Response, @Body() body: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'POST /mobile/v1/holds' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.service.createHold(ctx, req.header('idempotency-key'), body));
  }

  @Get('holds/:holdId')
  async getHold(@Req() req: Request, @Res() res: Response, @Param('holdId') holdId: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'GET /mobile/v1/holds/:holdId' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.service.getHold(ctx, holdId));
  }

  @Delete('holds/:holdId')
  async releaseHold(@Req() req: Request, @Res() res: Response, @Param('holdId') holdId: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'DELETE /mobile/v1/holds/:holdId' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.service.releaseHold(ctx, holdId));
  }

  @Post('bookings')
  @HttpCode(200)
  async createBooking(@Req() req: Request, @Res() res: Response, @Body() body: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'POST /mobile/v1/bookings' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.service.createBooking(ctx, req.header('idempotency-key'), body));
  }

  // ---- M3: mis reservas, postventa, check-in y pases (E07, E12–E22) ----
  @Get('home')
  async home(@Req() req: Request, @Res() res: Response): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'GET /mobile/v1/home' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.home(ctx));
  }

  @Get('bookings')
  async listBookings(@Req() req: Request, @Res() res: Response, @Query() query: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'GET /mobile/v1/bookings' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.list(ctx, query));
  }

  @Get('bookings/:bookingId')
  async bookingDetail(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'GET /mobile/v1/bookings/:bookingId' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.detail(ctx, id));
  }

  @Get('bookings/:bookingId/baggage-options')
  async baggageOptions(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'GET /mobile/v1/bookings/:bookingId/baggage-options' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.baggageOptions(ctx, id));
  }

  @Post('bookings/:bookingId/baggage')
  @HttpCode(200)
  async addBaggage(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string, @Body() body: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'POST /mobile/v1/bookings/:bookingId/baggage' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.addBaggage(ctx, id, req.header('idempotency-key'), body));
  }

  @Put('bookings/:bookingId/seats')
  async changeSeats(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string, @Body() body: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'PUT /mobile/v1/bookings/:bookingId/seats' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.changeSeats(ctx, id, req.header('idempotency-key'), body));
  }

  @Post('bookings/:bookingId/date-change/quotes')
  @HttpCode(200)
  async quoteDateChange(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string, @Body() body: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'POST /mobile/v1/bookings/:bookingId/date-change/quotes' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.quoteDateChange(ctx, id, body));
  }

  @Post('bookings/:bookingId/date-change')
  @HttpCode(200)
  async confirmDateChange(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string, @Body() body: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'POST /mobile/v1/bookings/:bookingId/date-change' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.confirmDateChange(ctx, id, req.header('idempotency-key'), body));
  }

  @Get('bookings/:bookingId/cancellation-quote')
  async cancellationQuote(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'GET /mobile/v1/bookings/:bookingId/cancellation-quote' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.cancellationQuote(ctx, id));
  }

  @Post('bookings/:bookingId/cancel')
  @HttpCode(200)
  async cancelBooking(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string, @Body() body: unknown): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'POST /mobile/v1/bookings/:bookingId/cancel' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.cancel(ctx, id, req.header('idempotency-key'), body));
  }

  @Post('bookings/:bookingId/check-in')
  @HttpCode(200)
  async checkIn(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'POST /mobile/v1/bookings/:bookingId/check-in' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.checkIn(ctx, id, req.header('idempotency-key')));
  }

  @Get('bookings/:bookingId/boarding-passes')
  async boardingPasses(@Req() req: Request, @Res() res: Response, @Param('bookingId') id: string): Promise<void> {
    const { ctx } = await this.begin(req, res, { auth: true, limit: 'auth', operation: 'GET /mobile/v1/bookings/:bookingId/boarding-passes' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, await this.deps.bookings.passes(ctx, id));
  }

  @Post('passengers/validate')
  @HttpCode(200)
  async validatePassengers(@Req() req: Request, @Res() res: Response, @Body() body: unknown): Promise<void> {
    await this.begin(req, res, { auth: true, limit: 'validate', operation: 'POST /mobile/v1/passengers/validate' });
    res.setHeader('Cache-Control', 'no-store'); reply(res, 200, this.deps.service.validatePassengers(body));
  }
}

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule { return { module: AppModule, controllers: [MobileController], providers: [{ provide: DEPS, useValue: deps }] }; }
}

/**
 * Middleware transversal y manejo de errores (se aplica igual en producción y en las pruebas):
 * identificadores de correlación/traza validados y devueltos, cabeceras de seguridad, sin CORS, JSON obligatorio con tope de tamaño,
 * un registro JSON por petición (sin PII) y respuestas de error en la forma única.
 */
export function configureApp(app: INestApplication, deps: AppDeps): void {
  const { config, logger, telemetry } = deps;
  const http = app as NestExpressApplication;
  http.disable('x-powered-by'); http.set('trust proxy', 1);
  // Sin ETag: Express la calcula por defecto y con ella un GET condicional (`If-None-Match`) respondería 304, un estado que el contrato no declara (auditoría MOVIL #2, H3). El diseño pide `no-store` o caché corta explícita, nunca validación por ETag.
  http.set('etag', false);
  // Sin ETag, `If-None-Match: *` aún haría que Express (`req.fresh`) responda 304: las cabeceras condicionales de la petición se ignoran.
  http.use((req: Request, _res: Response, next: NextFunction) => { delete req.headers['if-none-match']; delete req.headers['if-modified-since']; next(); });

  http.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('x-correlation-id'); const correlationId = isSafeCorrelationId(incoming) ? incoming : randomUUID();
    res.locals.correlationId = correlationId; res.locals.requestId = randomUUID(); res.locals.startedAt = Date.now(); guardOutput(res);
    res.setHeader('X-Correlation-Id', correlationId); res.setHeader('X-Request-Id', res.locals.requestId as string);
    // `traceparent` se devuelve solo si el de la app es válido (no se inventa uno); F12d lo generará cuando haya SDK.
    const traceparent = req.header('traceparent');
    if (isValidTraceparent(traceparent)) res.setHeader('traceparent', traceparent);
    const span = telemetry.startSpan('http.request', { 'http.method': req.method, correlation_id: correlationId });
    res.on('finish', () => {
      span.setAttribute('http.status_code', res.statusCode); span.end();
      const ctx = res.locals.ctx as RequestContext | undefined; const code = res.locals.errorCode as string | undefined;
      logger.record({
        operation: (res.locals.operation as string | undefined) ?? `${req.method} ${req.route?.path ?? 'unmatched'}`, status: res.statusCode,
        outcome: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'rejected' : 'ok', ms: Date.now() - (res.locals.startedAt as number), gatewayCalls: ctx?.gatewayCalls ?? 0,
        correlationId, requestId: res.locals.requestId as string, ...(traceIdOf(traceparent) ? { traceId: traceIdOf(traceparent) } : {}), ...(spanIdOf(traceparent) ? { spanId: spanIdOf(traceparent) } : {}),
        ...(code ? { errorCode: code } : {}), ...(res.locals.owner ? { ownerId: res.locals.owner as string } : {}), ...(res.locals.contractViolation ? { contractViolation: res.locals.contractViolation as string } : {})
      });
    });
    next();
  });
  http.use(helmet({ strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true }, contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, referrerPolicy: { policy: 'no-referrer' } }));
  http.use((req: Request, res: Response, next: NextFunction) => {
    if (config.production && req.header('x-forwarded-proto') === 'http') { send(res, new PublicError({ code: 'MALFORMED_REQUEST', category: 'VALIDATION', httpStatus: 400 })); return; }
    if ((req.method === 'POST' || req.method === 'PUT') && !/^application\/json(\s*;|$)/i.test(req.header('content-type') ?? '')) { send(res, new PublicError({ code: 'UNSUPPORTED_MEDIA_TYPE', category: 'VALIDATION', httpStatus: 415 })); return; }
    next();
  });
  // El cuerpo solo se lee en los métodos que lo tienen (POST y PUT): un GET nunca lee un cuerpo ni puede responder 413 (auditoría MOVIL #2, H3).
  const readJson = express.json({ limit: config.maxBodyBytes, type: 'application/json', strict: true });
  http.use((req: Request, res: Response, next: NextFunction) => (req.method === 'POST' || req.method === 'PUT' ? readJson(req, res, next) : next()));
  // Errores de la capa HTTP (cuerpo demasiado grande o JSON inválido) y cualquier otro: respuesta propia, sin detalles internos.
  http.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    void next; const type = (error as { type?: string } | undefined)?.type;
    if (type === 'entity.too.large') send(res, new PublicError({ code: 'PAYLOAD_TOO_LARGE', category: 'VALIDATION', httpStatus: 413 }));
    else if (type === 'entity.parse.failed' || type === 'charset.unsupported' || type === 'encoding.unsupported') send(res, new PublicError({ code: 'MALFORMED_REQUEST', category: 'VALIDATION', httpStatus: 400 }));
    else send(res, new PublicError({ code: 'INTERNAL_ERROR', category: 'INTERNAL', httpStatus: 500 }));
  });
  http.useGlobalFilters({
    catch(exception: unknown, host) {
      const res = host.switchToHttp().getResponse<Response>();
      if (exception instanceof PublicError) { send(res, exception); return; }
      const status = (exception as { getStatus?: () => number } | undefined)?.getStatus?.();
      if (status === 404) { send(res, new PublicError({ code: 'NOT_FOUND', category: 'NOT_FOUND', httpStatus: 404 })); return; }
      if (status === 405) { send(res, new PublicError({ code: 'MALFORMED_REQUEST', category: 'VALIDATION', httpStatus: 405 })); return; }
      telemetry.recordError(exception);
      send(res, new PublicError({ code: 'INTERNAL_ERROR', category: 'INTERNAL', httpStatus: 500 }));
    }
  });
}

/** Todo cuerpo de error cumple `ErrorEnvelope` y, si ya se conoce la operación, el esquema de ese estado en esa operación (también el 400 de JSON mal formado, que sale antes de saber la operación). */
const errorViolation = (res: Response, status: number, body: object): string | null => {
  const operation = res.locals.operation as string | undefined;
  return (operation ? contractValidator.check(operation, status, body) : null) ?? contractValidator.checkSchema('ErrorEnvelope', body);
};

function send(res: Response, error: PublicError): void {
  const correlationId = res.locals.correlationId as string;
  res.locals.errorCode = error.code;
  if (error.violation) res.locals.contractViolation = error.violation;
  if (error.retryAfterSeconds && error.category === 'RATE_LIMITED') res.setHeader('Retry-After', String(error.retryAfterSeconds));
  res.setHeader('Cache-Control', 'no-store');
  let status = error.httpStatus; let body = errorBody(error, correlationId);
  let violation = errorViolation(res, status, body);
  if (violation) { // un error que tampoco cumple el contrato nunca sale tal cual: sale el 502 de reemplazo, también validado
    const replacement = badGateway(); res.locals.contractViolation = violation; res.locals.errorCode = replacement.code; res.removeHeader('Retry-After');
    status = replacement.httpStatus; body = errorBody(replacement, correlationId); violation = errorViolation(res, status, body);
    if (violation) { res.locals.contractViolation = violation; res.status(status).end(); return; } // no puede ocurrir: sin cuerpo antes que un cuerpo sin validar
  }
  emit(res, status, body);
}

export async function createApp(deps: AppDeps): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(deps), { bodyParser: false, logger: false });
  configureApp(app, deps);
  return app;
}
