/* global beforeAll, beforeEach, afterEach */
import { Buffer } from 'node:buffer';
import { context, ROOT_CONTEXT, SpanKind, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { createOriginMatcher } from '../src/telemetry/origins';
import { AllowlistSpanProcessor } from '../src/telemetry/processors';
import { createFpSampler } from '../src/telemetry/sampler';
import { carrierFromHeaders, contextFromCarrier, currentTraceCarrier, markSpanError, withSpan } from '../src/telemetry/spans';

// F12d2: contexto guardado (carrier), spans de negocio y muestreo heredado por las etapas asíncronas.
const exporter = new InMemorySpanExporter();
const VALID = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
beforeAll(() => { context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
beforeEach(() => { trace.disable(); exporter.reset(); trace.setGlobalTracerProvider(new BasicTracerProvider({ sampler: createFpSampler(1, 0), spanProcessors: [new SimpleSpanProcessor(exporter)] })); });
afterEach(() => { trace.disable(); });

describe('currentTraceCarrier (sobre de la outbox, columna de eventos y cabeceras AMQP)', () => {
  it('con un span muestreado y grabando devuelve el traceparent de ese span', () => {
    const span = trace.getTracer('t').startSpan('s');
    const carrier = context.with(trace.setSpan(ROOT_CONTEXT, span), () => currentTraceCarrier());
    expect(carrier).toEqual({ traceparent: `00-${span.spanContext().traceId}-${span.spanContext().spanId}-01` });
  });

  it('sin span activo, sin SDK o con un span sin muestrear no devuelve nada: telemetría apagada = sin cambios', () => {
    expect(currentTraceCarrier()).toBeUndefined();
    const unsampled = trace.getTracer('t').startSpan('s', {}, trace.setSpanContext(ROOT_CONTEXT, { traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331', traceFlags: 0, isRemote: true }));
    expect(context.with(trace.setSpan(ROOT_CONTEXT, unsampled), () => currentTraceCarrier())).toBeUndefined();
    trace.disable();
    // Sin SDK el tracer no-op hereda el contexto del padre pero no graba: tampoco se escribe.
    const remote = contextFromCarrier({ traceparent: VALID })!;
    const noop = trace.getTracer('t').startSpan('s', {}, remote);
    expect(context.with(trace.setSpan(remote, noop), () => currentTraceCarrier())).toBeUndefined();
  });
});

describe('contextFromCarrier y carrierFromHeaders', () => {
  it('reconstruye un contexto remoto válido y rechaza valores inválidos sin lanzar', () => {
    const ctx = contextFromCarrier({ traceparent: VALID })!;
    expect(trace.getSpanContext(ctx)).toMatchObject({ traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331', isRemote: true });
    for (const bad of [undefined, null, 'x', {}, { traceparent: 12 }, { traceparent: 'no-es-un-traceparent' }, { traceparent: `${VALID}${'0'.repeat(100)}` }, { traceparent: '00-00000000000000000000000000000000-0000000000000000-01' }]) expect(contextFromCarrier(bad)).toBeUndefined();
  });

  it('carrierFromHeaders solo acepta texto', () => {
    expect(carrierFromHeaders({ traceparent: VALID, tracestate: 'a=b' })).toEqual({ traceparent: VALID, tracestate: 'a=b' });
    expect(carrierFromHeaders({ traceparent: VALID })).toEqual({ traceparent: VALID });
    expect(carrierFromHeaders({ traceparent: Buffer.from(VALID) })).toBeUndefined();
    expect(carrierFromHeaders(undefined)).toBeUndefined();
    expect(carrierFromHeaders({})).toBeUndefined();
  });
});

describe('withSpan', () => {
  it('abre el span, lo deja activo en fn y lo cierra (síncrono y asíncrono)', async () => {
    const seen: Array<string | undefined> = [];
    expect(withSpan('a', {}, () => { seen.push(trace.getActiveSpan()?.spanContext().spanId); return 1; })).toBe(1);
    expect(await withSpan('b', { attributes: { 'fp.batch_size': 3 } }, async () => { seen.push(trace.getActiveSpan()?.spanContext().spanId); return 2; })).toBe(2);
    const [a, b] = exporter.getFinishedSpans();
    expect([a?.name, b?.name]).toEqual(['a', 'b']);
    expect(seen).toEqual([a?.spanContext().spanId, b?.spanContext().spanId]);
    expect(b?.attributes).toEqual({ 'fp.batch_size': 3 });
  });

  it('un fallo deja error.type y estado de error sin mensaje, y se propaga tal cual', async () => {
    await expect(withSpan('x', {}, async () => { throw new TypeError('valor recibido: persona@example.com'); })).rejects.toThrow('persona@');
    expect(() => withSpan('y', {}, () => { throw new RangeError('otro'); })).toThrow(RangeError);
    const [x, y] = exporter.getFinishedSpans();
    expect(x?.attributes).toEqual({ 'error.type': 'TypeError' }); expect(x?.status).toEqual({ code: 2 });
    expect(y?.attributes).toEqual({ 'error.type': 'RangeError' });
    expect(JSON.stringify(exporter.getFinishedSpans().map((span) => span.status))).not.toContain('persona');
    markSpanError(undefined, 'X'); markSpanError(trace.getTracer('t').startSpan('z'), undefined);
  });

  it('con un carrier como padre cuelga de ese contexto y hereda su decisión de muestreo, no el 5 % del tick', () => {
    // El tick (scheduler.*) está al 0 %; el contexto guardado fue muestreado: el span hijo se graba igual.
    const tick = trace.getTracer('t').startSpan('scheduler.dispatch-pending', {}, ROOT_CONTEXT);
    expect(tick.isRecording()).toBe(false);
    context.with(trace.setSpan(ROOT_CONTEXT, tick), () => withSpan('publish booking.confirmed', { kind: 'producer', parent: { traceparent: VALID }, linkToActive: true }, () => undefined));
    const [producer] = exporter.getFinishedSpans();
    expect(producer?.kind).toBe(SpanKind.PRODUCER);
    expect(producer?.spanContext().traceId).toBe('0af7651916cd43dd8448eb211c80319c');
    expect(producer?.parentSpanContext?.spanId).toBe('b7ad6b7169203331');
    expect(producer?.links).toHaveLength(0); // el tick no está muestreado: no hay traza a la que enlazar
    // Un contexto guardado sin muestrear tampoco se graba.
    withSpan('process x.y', { kind: 'consumer', parent: { traceparent: VALID.replace(/-01$/, '-00') } }, () => undefined);
    expect(exporter.getFinishedSpans()).toHaveLength(1);
  });

  it('un carrier inválido cae al contexto activo en vez de fallar', () => {
    const parent = trace.getTracer('t').startSpan('padre');
    context.with(trace.setSpan(ROOT_CONTEXT, parent), () => withSpan('hijo', { parent: { traceparent: 'basura' } }, () => undefined));
    expect(exporter.getFinishedSpans()[0]?.parentSpanContext?.spanId).toBe(parent.spanContext().spanId);
  });
});

describe('T7: ruta comodín de Nest (`/{*path}`)', () => {
  const OWN = createOriginMatcher(['127.0.0.1:3100']);
  const exported = (attributes: Record<string, string | number>, name = 'GET') => {
    const sink = new InMemorySpanExporter();
    const tracer = new BasicTracerProvider({ spanProcessors: [new AllowlistSpanProcessor(new SimpleSpanProcessor(sink), OWN)] }).getTracer('t');
    tracer.startSpan(name, { kind: SpanKind.SERVER, attributes }).end();
    return sink.getFinishedSpans()[0]!;
  };

  it('un SERVER cuya ruta es el comodín no exporta http.route ni lo lleva en el nombre', () => {
    const span = exported({ 'http.request.method': 'POST', 'http.route': '/{*path}', 'http.response.status_code': 401 });
    expect(span.name).toBe('POST');
    expect(span.attributes).toEqual({ 'http.request.method': 'POST', 'http.response.status_code': 401 });
    expect(JSON.stringify(span)).not.toContain('{*path}');
  });

  it('una capa comodín ignorada deja `/{*path}` como prefijo de la ruta del SERVER: se quita y queda la ruta plantilla real', () => {
    const span = exported({ 'http.request.method': 'POST', 'http.route': '/{*path}/api/v2/vuelos/bookings/:id' });
    expect(span.attributes['http.route']).toBe('/api/v2/vuelos/bookings/:id');
    expect(span.name).toBe('POST /api/v2/vuelos/bookings/:id');
    expect(JSON.stringify(span)).not.toContain('{*path}');
  });

  it('la ruta plantilla real se conserva', () => {
    const span = exported({ 'http.request.method': 'GET', 'http.route': '/api/v2/vuelos/bookings/:bookingId' });
    expect(span.name).toBe('GET /api/v2/vuelos/bookings/:bookingId');
    expect(span.attributes['http.route']).toBe('/api/v2/vuelos/bookings/:bookingId');
  });
});
