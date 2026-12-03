// Procesadores de spans (F12d-1, T5 y T6).
// - AllowlistSpanProcessor (§4.6): lista blanca (nunca lista negra) aplicada ANTES del exportador.
// - EdgeSpanProcessor: enlace al contexto externo en el borde y `fp.cold_start` en el primer span SERVER del proceso.
import { SpanKind, type Attributes, type Context, type Link } from '@opentelemetry/api';
import type { ReadableSpan, Span, SpanProcessor } from '@opentelemetry/sdk-trace-base';
import { EXTERNAL_LINK_KEY } from './propagator';

export const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  'http.request.method', 'http.route', 'http.response.status_code',
  'rpc.system', 'rpc.service', 'rpc.method', 'rpc.grpc.status_code',
  'messaging.system', 'messaging.destination.name', 'messaging.operation.type', 'messaging.message.id', 'messaging.message.delivery_count',
  'db.system.name', 'db.operation.name', 'server.address', 'server.port', 'error.type',
  'fp.correlation_id', 'fp.operation', 'fp.domain', 'fp.outcome', 'fp.catalog_code', 'fp.event_type', 'fp.task', 'fp.batch_size', 'fp.cabin_class', 'fp.api_version', 'fp.cold_start'
]);

/**
 * Ruta comodín de Nest/Express 5 (`/{*path}`): Nest registra así su middleware con `forRoutes('*')`, y no es una ruta plantilla real.
 * La instrumentación de Express no genera spans para esas capas (F12d2 T7). Como una capa ignorada no se saca de la pila de rutas de la
 * instrumentación, la ruta del SERVER llega como `/{*path}/api/v2/...`: se le quita el segmento comodín, y si no queda nada
 * (la respuesta salió de una capa comodín) no se exporta `http.route` y el nombre queda en el método.
 */
export const CATCH_ALL_ROUTE = /\{\*[^}]*\}/;
const CATCH_ALL_SEGMENT = /\/\{\*[^}]*\}/g;

export function sanitizeAttributes(attributes: Attributes | undefined, isOwnOrigin: (host: unknown, port: unknown) => boolean): Attributes {
  const clean: Attributes = {};
  if (!attributes) return clean;
  for (const [key, value] of Object.entries(attributes)) if (ALLOWED_ATTRIBUTES.has(key) && value !== undefined) clean[key] = value;
  if (typeof clean['http.route'] === 'string' && CATCH_ALL_ROUTE.test(clean['http.route'])) {
    const route = clean['http.route'].replace(CATCH_ALL_SEGMENT, '').replace(/\/{2,}/g, '/');
    if (route && route !== '/') clean['http.route'] = route; else delete clean['http.route'];
  }
  // server.address y server.port solo de orígenes propios (Booking, Supabase y otros externos no salen).
  if (!isOwnOrigin(attributes['server.address'], attributes['server.port'])) { delete clean['server.address']; delete clean['server.port']; }
  return clean;
}

/** Nombre con la ruta plantilla: nunca la URL real (puede llevar identificadores). */
function sanitizeName(span: ReadableSpan, attributes: Attributes): string {
  const method = attributes['http.request.method'];
  if (typeof method !== 'string') return span.name;
  const route = attributes['http.route'];
  return typeof route === 'string' && route ? `${method} ${route}` : method;
}

export function sanitizeSpan(span: ReadableSpan, isOwnOrigin: (host: unknown, port: unknown) => boolean): ReadableSpan {
  const attributes = sanitizeAttributes(span.attributes, isOwnOrigin);
  // Prisma: solo la operación (findMany, queryRaw...), nunca el modelo ni la consulta ni sus parámetros.
  if (span.name === 'prisma:client:operation' && typeof span.attributes.method === 'string') { attributes['db.system.name'] = 'postgresql'; attributes['db.operation.name'] = span.attributes.method; }
  const events = span.events.map((event) => ({
    name: event.name, time: event.time, droppedAttributesCount: 0,
    // De las excepciones solo el tipo: el mensaje y la pila pueden llevar el valor recibido.
    attributes: pick(event.attributes, ['exception.type'])
  }));
  const links = span.links.map((link: Link) => ({ context: link.context, attributes: sanitizeAttributes(link.attributes, isOwnOrigin), droppedAttributesCount: 0 }));
  // El mensaje de estado puede copiar el mensaje de la excepción: solo se conserva el código.
  const status = { code: span.status.code };
  return Object.create(span, {
    name: { value: sanitizeName(span, attributes), enumerable: true },
    attributes: { value: attributes, enumerable: true },
    events: { value: events, enumerable: true },
    links: { value: links, enumerable: true },
    status: { value: status, enumerable: true }
  }) as ReadableSpan;
}

function pick(attributes: Attributes | undefined, keys: string[]): Attributes {
  const picked: Attributes = {};
  for (const key of keys) if (attributes && attributes[key] !== undefined) picked[key] = attributes[key];
  return picked;
}

export class AllowlistSpanProcessor implements SpanProcessor {
  constructor(private readonly delegate: SpanProcessor, private readonly isOwnOrigin: (host: unknown, port: unknown) => boolean) {}
  onStart(span: Span, parentContext: Context): void { this.delegate.onStart(span, parentContext); }
  onEnd(span: ReadableSpan): void { this.delegate.onEnd(sanitizeSpan(span, this.isOwnOrigin)); }
  forceFlush(): Promise<void> { return this.delegate.forceFlush(); }
  shutdown(): Promise<void> { return this.delegate.shutdown(); }
}

export class EdgeSpanProcessor implements SpanProcessor {
  private coldStartPending = true;
  onStart(span: Span, parentContext: Context): void {
    if (span.kind !== SpanKind.SERVER) return;
    if (this.coldStartPending) { this.coldStartPending = false; span.setAttribute('fp.cold_start', true); }
    const external = parentContext.getValue(EXTERNAL_LINK_KEY);
    if (external) span.addLink({ context: external as Link['context'] });
  }
  onEnd(): void { /* sin acción */ }
  forceFlush(): Promise<void> { return Promise.resolve(); }
  shutdown(): Promise<void> { return Promise.resolve(); }
}
