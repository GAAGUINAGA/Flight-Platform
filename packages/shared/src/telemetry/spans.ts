// Spans manuales y contexto guardado (F12d-2; diseño §4.4 y §4.5).
// - `withSpan`: abre un span de negocio, lo deja activo mientras corre `fn` y lo cierra marcando el error SIN mensaje (solo `error.type`).
// - `currentTraceCarrier`: el `traceparent` del span activo, SOLO si está muestreado. Sin SDK o con un span sin muestrear devuelve `undefined`,
//   y de ahí sale la regla «telemetría apagada = nada se escribe» (sobre de la outbox, columna de `webhooks.events`, cabeceras AMQP).
// - `contextFromCarrier`: reconstruye un contexto remoto a partir de un `traceparent` guardado (el padre de las etapas asíncronas).
// Solo usa @opentelemetry/api y @opentelemetry/core: sin SDK registrado todo es no-op y `fn` se ejecuta igual.
import { context, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace, TraceFlags, type Attributes, type Context, type Link, type Span } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';

const w3c = new W3CTraceContextPropagator();
const TRACER = 'fp-business';
const MAX_TRACEPARENT = 55;
const KINDS = { internal: SpanKind.INTERNAL, client: SpanKind.CLIENT, producer: SpanKind.PRODUCER, consumer: SpanKind.CONSUMER } as const;

/** Contexto de traza guardado fuera del proceso (sobre de la outbox, columna de eventos, cabeceras AMQP). */
export interface TraceCarrier { traceparent: string; tracestate?: string }

export interface SpanSpec {
  kind?: keyof typeof KINDS;
  attributes?: Attributes;
  /** Padre explícito: un contexto guardado (carrier) o un `Context`. Sin él, el padre es el contexto activo. */
  parent?: TraceCarrier | Context | undefined;
  /** Enlaza el span con el span activo al abrirlo (p. ej. el tick del scheduler), si está muestreado. */
  linkToActive?: boolean;
}

function isCarrier(value: unknown): value is TraceCarrier {
  return typeof value === 'object' && value !== null && typeof (value as { traceparent?: unknown }).traceparent === 'string';
}

/** El `traceparent` del span activo (y su `tracestate`), solo si es válido y está muestreado. */
export function currentTraceCarrier(from: Context = context.active()): TraceCarrier | undefined {
  const spanContext = trace.getSpanContext(from);
  if (!spanContext || !trace.isSpanContextValid(spanContext) || (spanContext.traceFlags & TraceFlags.SAMPLED) === 0) return undefined;
  // Sin SDK, el tracer no-op devuelve un span que hereda el contexto del padre pero no graba: no se escribe nada (telemetría apagada = sin cambios).
  if (!trace.getSpan(from)?.isRecording()) return undefined;
  const out: Record<string, string> = {};
  w3c.inject(from, out, { set: (target, key, value) => { (target as Record<string, string>)[key] = value; } });
  return out.traceparent ? { traceparent: out.traceparent, ...(out.tracestate ? { tracestate: out.tracestate } : {}) } : undefined;
}

/** Contexto remoto a partir de un `traceparent` guardado; `undefined` si falta o no es válido (nunca lanza). */
export function contextFromCarrier(carrier: unknown, base: Context = ROOT_CONTEXT): Context | undefined {
  if (!isCarrier(carrier) || carrier.traceparent.length > MAX_TRACEPARENT) return undefined;
  const extracted = w3c.extract(base, { traceparent: carrier.traceparent, ...(typeof carrier.tracestate === 'string' ? { tracestate: carrier.tracestate } : {}) }, {
    keys: (target) => Object.keys(target as object), get: (target, key) => (target as Record<string, string | undefined>)[key]
  });
  const spanContext = trace.getSpanContext(extracted);
  return spanContext && trace.isSpanContextValid(spanContext) ? extracted : undefined;
}

/** Contexto de traza de las cabeceras de un mensaje AMQP (`traceparent` y `tracestate` como texto); `undefined` si no hay. */
export function carrierFromHeaders(headers: Record<string, unknown> | undefined): TraceCarrier | undefined {
  const traceparent = headers?.traceparent;
  if (typeof traceparent !== 'string' || !traceparent) return undefined;
  const tracestate = headers?.tracestate;
  return { traceparent, ...(typeof tracestate === 'string' && tracestate ? { tracestate } : {}) };
}

export type TraceSpan = Span;

/** Marca el span como fallido con un código interno (nunca un mensaje); no hace nada si no hay span o `errorType` es `undefined`. */
export function markSpanError(span: Span | undefined, errorType: string | undefined): void {
  if (!span || !errorType) return;
  span.setAttribute('error.type', errorType);
  span.setStatus({ code: SpanStatusCode.ERROR });
}

function fail(span: Span, error: unknown): void {
  span.setAttribute('error.type', error instanceof Error ? error.name : 'Error');
  span.setStatus({ code: SpanStatusCode.ERROR });
}

const isPromise = (value: unknown): value is Promise<unknown> => typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';

/** Abre `name`, lo deja activo durante `fn` y lo cierra al terminar (también si `fn` es asíncrona o lanza). */
export function withSpan<T>(name: string, spec: SpanSpec, fn: (span: Span) => T): T {
  const parent = isCarrier(spec.parent) ? (contextFromCarrier(spec.parent) ?? context.active()) : (spec.parent ?? context.active());
  const links: Link[] = [];
  if (spec.linkToActive) {
    const active = trace.getSpanContext(context.active());
    if (active && trace.isSpanContextValid(active) && (active.traceFlags & TraceFlags.SAMPLED) !== 0) links.push({ context: active });
  }
  const span = trace.getTracer(TRACER).startSpan(name, { kind: KINDS[spec.kind ?? 'internal'], ...(spec.attributes ? { attributes: spec.attributes } : {}), ...(links.length ? { links } : {}) }, parent);
  let result: T;
  try { result = context.with(trace.setSpan(parent, span), () => fn(span)); } catch (error) { fail(span, error); span.end(); throw error; }
  if (isPromise(result)) {
    return result.then((value) => { span.end(); return value; }, (error: unknown) => { fail(span, error); span.end(); throw error; }) as T;
  }
  span.end();
  return result;
}
