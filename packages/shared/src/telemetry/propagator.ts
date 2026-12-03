// Propagador compuesto (F12d-1, T3; diseño §4.3).
// - Extrae primero `x-fp-traceparent`; si no viene, `traceparent` solo en saltos internos.
// - En el borde, un `traceparent` sin `x-fp-traceparent` es externo: no es padre, queda como enlace (EXTERNAL_LINK_KEY).
// - Inyecta `traceparent` + `x-fp-traceparent` solo hacia orígenes propios. Sin `baggage`.
import { context as otelContext, createContextKey, trace, type Context, type SpanContext, type TextMapGetter, type TextMapPropagator, type TextMapSetter } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';

export const FP_TRACEPARENT = 'x-fp-traceparent';
export const EXTERNAL_LINK_KEY = createContextKey('fp.external_link');
/** Marca de supresión por destino (audit-58 H1): con ella el propagador no escribe NINGÚN encabezado, aunque el destino figure en FP_TRACE_PROPAGATE_TO. */
export const SUPPRESS_PROPAGATION_KEY = createContextKey('fp.suppress_propagation');

/**
 * Ejecuta `fn` sin propagar contexto de traza (traceparent, tracestate, baggage, x-fp-traceparent) en HTTP ni en gRPC.
 * Se usa en toda salida hacia Booking (webhooks, stock gRPC, API de pagos). Los spans CLIENT locales siguen existiendo; el contexto no sale.
 * La marca viaja en el Context activo y, sin SDK registrado, la función se ejecuta tal cual.
 */
export function withoutTracePropagation<T>(fn: () => T): T {
  return otelContext.with(otelContext.active().setValue(SUPPRESS_PROPAGATION_KEY, true), fn);
}

const w3c = new W3CTraceContextPropagator();

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function viaHeader<C>(getter: TextMapGetter<C>, header: string): TextMapGetter<C> {
  // El contexto interno no usa `tracestate` (lo puede reescribir la capa de entrada de Cloud Run).
  return { keys: getter.keys.bind(getter), get: (carrier, key) => (key === 'traceparent' ? getter.get(carrier, header) : undefined) };
}

export interface FpPropagatorOptions {
  edge: boolean;
  /** Decide si el destino (host, puerto) es un origen propio. */
  isOwnOrigin: (host: unknown, port: unknown) => boolean;
}

/** Destino de un span CLIENT según sus atributos de servidor (undici, grpc y http los fijan antes de inyectar). */
function destinationOf(context: Context): { known: boolean; host?: unknown; port?: unknown } {
  const span = trace.getSpan(context) as unknown as { attributes?: Record<string, unknown> } | undefined;
  const attributes = span?.attributes;
  if (!attributes) return { known: false };
  const host = attributes['server.address'] ?? attributes['net.peer.name'];
  const port = attributes['server.port'] ?? attributes['net.peer.port'];
  return host === undefined ? { known: false } : { known: true, host, port };
}

export class FpPropagator implements TextMapPropagator {
  constructor(private readonly options: FpPropagatorOptions) {}

  fields(): string[] { return [FP_TRACEPARENT, 'traceparent', 'tracestate']; }

  inject(context: Context, carrier: unknown, setter: TextMapSetter): void {
    // La supresión por destino tiene prioridad sobre la lista de orígenes propios.
    if (context.getValue(SUPPRESS_PROPAGATION_KEY) === true) return;
    const spanContext = trace.getSpanContext(context);
    if (!spanContext || !trace.isSpanContextValid(spanContext)) return;
    // Seguro por omisión: si no se conoce el destino, no se inyecta nada.
    const destination = destinationOf(context);
    if (!destination.known || !this.options.isOwnOrigin(destination.host, destination.port)) return;
    const headers: Record<string, string> = {};
    w3c.inject(context, headers, { set: (target, key, value) => { (target as Record<string, string>)[key] = value; } });
    if (headers.traceparent) {
      setter.set(carrier, 'traceparent', headers.traceparent);
      setter.set(carrier, FP_TRACEPARENT, headers.traceparent);
    }
    if (headers.tracestate) setter.set(carrier, 'tracestate', headers.tracestate);
  }

  extract(context: Context, carrier: unknown, getter: TextMapGetter): Context {
    const internal = first(getter.get(carrier, FP_TRACEPARENT));
    if (internal) return w3c.extract(context, carrier, viaHeader(getter, FP_TRACEPARENT));
    if (this.options.edge) {
      const external = w3c.extract(context, carrier, getter);
      const link = trace.getSpanContext(external);
      // Contexto externo (p. ej. Booking): no es padre; se conserva para enlazarlo. La bandera de muestreo entrante se ignora.
      return link && trace.isSpanContextValid(link) ? context.setValue(EXTERNAL_LINK_KEY, { ...link, traceFlags: 0 } satisfies SpanContext) : context;
    }
    return w3c.extract(context, carrier, getter);
  }
}
