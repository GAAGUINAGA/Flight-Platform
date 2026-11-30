/* global beforeAll, afterAll */
import { context, propagation, ROOT_CONTEXT, SpanKind, trace, type Context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SamplingDecision, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import pino from 'pino';
import { loggerOptions, REDACTED_LOG_PATHS } from '../src/logger';
import { type TelemetryEnv } from '../src/telemetry/config';
import { createOriginMatcher } from '../src/telemetry/origins';
import { contractLogFields, traceLogFields } from '../src/telemetry/log-fields';
import { AllowlistSpanProcessor, EdgeSpanProcessor } from '../src/telemetry/processors';
import { EXTERNAL_LINK_KEY, FP_TRACEPARENT, FpPropagator, withoutTracePropagation } from '../src/telemetry/propagator';
import { createFpSampler } from '../src/telemetry/sampler';
import { runSchedulerTask } from '../src/telemetry/scheduler';

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const OWN = createOriginMatcher(['127.0.0.1:3100', '127.0.0.1:50051']);
const getter = { keys: (carrier: Record<string, string>) => Object.keys(carrier), get: (carrier: Record<string, string>, key: string) => carrier[key] };
const setter = { set: (carrier: Record<string, string>, key: string, value: string) => { carrier[key] = value; } };
const remoteParent = (flags: number): Context => trace.setSpanContext(ROOT_CONTEXT, { traceId: TRACE_ID, spanId: 'b7ad6b7169203331', traceFlags: flags, isRemote: true });
const shouldSample = (sampler: ReturnType<typeof createFpSampler>, ctx: Context, name: string) => sampler.shouldSample(ctx, TRACE_ID, name, SpanKind.SERVER, {}, []).decision;

beforeAll(() => { context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable()); });
afterAll(() => { context.disable(); propagation.disable(); });

describe('TEL-U1 lista blanca de atributos', () => {
  it('elimina lo que no está en la lista, las URL, client.address, el mensaje de excepción y el de estado; conserva http.route y fp.*', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new BasicTracerProvider({ spanProcessors: [new AllowlistSpanProcessor(new SimpleSpanProcessor(exporter), OWN)] });
    const span = provider.getTracer('t').startSpan('GET', { kind: SpanKind.SERVER, attributes: {
      'http.request.method': 'GET', 'http.route': '/api/v2/vuelos/bookings/:id', 'http.response.status_code': 200,
      'url.full': 'http://x/api/v2/vuelos/bookings/ABC123?email=a@b.c', 'url.path': '/api/v2/vuelos/bookings/ABC123', 'url.query': 'email=a@b.c',
      'client.address': '203.0.113.9', 'user_agent.original': 'curl/8', 'http.target': '/x', 'enduser.id': 'owner-1', ownerId: 'owner-1', pnr: 'ABC123',
      'fp.correlation_id': 'corr-1', 'fp.operation': 'reservas.crear', 'server.address': 'booking.example.com', 'server.port': 443, 'db.statement': 'select * from t where email = $1'
    } });
    span.recordException(new Error('valor recibido: persona@example.com'));
    span.setStatus({ code: 2, message: 'valor recibido: persona@example.com' });
    span.end();
    const [exported] = exporter.getFinishedSpans();
    expect(Object.keys(exported.attributes).sort()).toEqual(['fp.correlation_id', 'fp.operation', 'http.request.method', 'http.response.status_code', 'http.route']);
    expect(exported.name).toBe('GET /api/v2/vuelos/bookings/:id');
    expect(exported.events[0].attributes).toEqual({ 'exception.type': 'Error' });
    expect(exported.status).toEqual({ code: 2 });
    expect(JSON.stringify([exported.attributes, exported.events, exported.status, exported.name])).not.toMatch(/persona@|ABC123|owner-1|203\.0\.113/);
  });
  it('server.address y server.port se conservan solo para orígenes propios', () => {
    const exporter = new InMemorySpanExporter();
    const tracer = new BasicTracerProvider({ spanProcessors: [new AllowlistSpanProcessor(new SimpleSpanProcessor(exporter), OWN)] }).getTracer('t');
    tracer.startSpan('a', { attributes: { 'server.address': '127.0.0.1', 'server.port': 3100 } }).end();
    tracer.startSpan('b', { attributes: { 'server.address': 'booking.example.com', 'server.port': 443 } }).end();
    const [own, external] = exporter.getFinishedSpans();
    expect(own.attributes).toEqual({ 'server.address': '127.0.0.1', 'server.port': 3100 });
    expect(external.attributes).toEqual({});
  });
});

describe('TEL-U2 sampler', () => {
  it('raíces de petición al 100 % y scheduler a su tasa', () => {
    const sampler = createFpSampler(1, 0);
    expect(shouldSample(sampler, ROOT_CONTEXT, 'GET /x')).toBe(SamplingDecision.RECORD_AND_SAMPLED);
    expect(shouldSample(sampler, ROOT_CONTEXT, 'scheduler.expire-holds')).toBe(SamplingDecision.NOT_RECORD);
    expect(shouldSample(createFpSampler(1, 1), ROOT_CONTEXT, 'scheduler.expire-holds')).toBe(SamplingDecision.RECORD_AND_SAMPLED);
  });
  it('la tasa del scheduler es proporcional (5 % ± margen sobre 4000 trazas)', () => {
    const sampler = createFpSampler(1, 0.05);
    let sampled = 0;
    for (let i = 0; i < 4000; i += 1) {
      const traceId = (i + 1).toString(16).padStart(8, '0') + Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, '0') + 'a'.repeat(16);
      if (sampler.shouldSample(ROOT_CONTEXT, traceId, 'scheduler.stock-sync', SpanKind.INTERNAL, {}, []).decision === SamplingDecision.RECORD_AND_SAMPLED) sampled += 1;
    }
    expect(sampled / 4000).toBeGreaterThan(0.02);
    expect(sampled / 4000).toBeLessThan(0.09);
  });
  it('ParentBased en saltos internos: sigue la decisión del padre', () => {
    const sampler = createFpSampler(0, 0);
    expect(shouldSample(sampler, remoteParent(1), 'POST /internal')).toBe(SamplingDecision.RECORD_AND_SAMPLED);
    expect(shouldSample(createFpSampler(1, 1), remoteParent(0), 'POST /internal')).toBe(SamplingDecision.NOT_RECORD);
  });
  it('el borde ignora la bandera entrante: un traceparent externo no decide el muestreo', () => {
    const propagator = new FpPropagator({ edge: true, isOwnOrigin: OWN });
    const sampledByBooking = propagator.extract(ROOT_CONTEXT, { traceparent: `00-${TRACE_ID}-b7ad6b7169203331-01` }, getter);
    const unsampledByBooking = propagator.extract(ROOT_CONTEXT, { traceparent: `00-${TRACE_ID}-b7ad6b7169203331-00` }, getter);
    expect(shouldSample(createFpSampler(0, 0), sampledByBooking, 'POST /api/v2')).toBe(SamplingDecision.NOT_RECORD);
    expect(shouldSample(createFpSampler(1, 1), unsampledByBooking, 'POST /api/v2')).toBe(SamplingDecision.RECORD_AND_SAMPLED);
  });
});

describe('TEL-U2 (T9) raíz scheduler.<tarea>', () => {
  const run = async (schedulerRatio: number, fail = false) => {
    const exporter = new InMemorySpanExporter();
    const provider = new BasicTracerProvider({ sampler: createFpSampler(1, schedulerRatio), spanProcessors: [new SimpleSpanProcessor(exporter)] });
    trace.setGlobalTracerProvider(provider);
    try {
      await runSchedulerTask('expire-holds', async () => {
        const child = trace.getTracer('c').startSpan('GET', { kind: SpanKind.CLIENT });
        child.end();
        if (fail) throw new Error('detalle interno con persona@example.com');
      }).catch(() => undefined);
    } finally { trace.disable(); }
    return exporter.getFinishedSpans();
  };
  it('es una traza raíz con fp.task y sus hijos cuelgan de ella', async () => {
    const spans = await run(1);
    const root = spans.find((span) => span.name === 'scheduler.expire-holds')!;
    expect(root.parentSpanContext).toBeUndefined();
    expect(root.attributes['fp.task']).toBe('expire-holds');
    expect(spans.find((span) => span.name === 'GET')!.parentSpanContext?.spanId).toBe(root.spanContext().spanId);
  });
  it('con tasa 0 no se exporta nada, ni la raíz ni sus hijos (ParentBased)', async () => { expect(await run(0)).toHaveLength(0); });
  it('un fallo marca el error con el tipo y se relanza; el mensaje no se registra como atributo', async () => {
    const root = (await run(1, true)).find((span) => span.name === 'scheduler.expire-holds')!;
    expect(root.status.code).toBe(2);
    expect(root.attributes['error.type']).toBe('Error');
    expect(JSON.stringify(root.attributes)).not.toMatch(/persona@/);
  });
});

describe('TEL-U3 propagador compuesto', () => {
  const traceparent = (spanId: string, flags = '01') => `00-${TRACE_ID}-${spanId}-${flags}`;
  const internalNode = new FpPropagator({ edge: false, isOwnOrigin: OWN });
  const edgeNode = new FpPropagator({ edge: true, isOwnOrigin: OWN });

  it('prefiere x-fp-traceparent sobre traceparent', () => {
    const ctx = internalNode.extract(ROOT_CONTEXT, { [FP_TRACEPARENT]: traceparent('1111111111111111'), traceparent: traceparent('2222222222222222') }, getter);
    expect(trace.getSpanContext(ctx)?.spanId).toBe('1111111111111111');
  });
  it('en un salto interno usa traceparent si no hay x-fp-traceparent', () => {
    const ctx = internalNode.extract(ROOT_CONTEXT, { traceparent: traceparent('2222222222222222') }, getter);
    expect(trace.getSpanContext(ctx)?.spanId).toBe('2222222222222222');
  });
  it('en el borde, un traceparent sin x-fp-traceparent es externo: no es padre y queda como enlace; el span SERVER lo enlaza', () => {
    const ctx = edgeNode.extract(ROOT_CONTEXT, { traceparent: traceparent('2222222222222222') }, getter);
    expect(trace.getSpanContext(ctx)).toBeUndefined();
    expect(ctx.getValue(EXTERNAL_LINK_KEY)).toMatchObject({ traceId: TRACE_ID, spanId: '2222222222222222' });
    const exporter = new InMemorySpanExporter();
    const tracer = new BasicTracerProvider({ spanProcessors: [new EdgeSpanProcessor(), new SimpleSpanProcessor(exporter)] }).getTracer('t');
    tracer.startSpan('GET', { kind: SpanKind.SERVER }, ctx).end();
    tracer.startSpan('GET', { kind: SpanKind.SERVER }, ctx).end();
    const [first, second] = exporter.getFinishedSpans();
    expect(first.parentSpanContext).toBeUndefined();
    expect(first.spanContext().traceId).not.toBe(TRACE_ID);
    expect(first.links).toHaveLength(1);
    expect(first.links[0].context.spanId).toBe('2222222222222222');
    expect(first.attributes['fp.cold_start']).toBe(true); // T6: solo el primer SERVER del proceso
    expect(second.attributes['fp.cold_start']).toBeUndefined();
  });
  it('en el borde, x-fp-traceparent sí es padre (llamada interna)', () => {
    const ctx = edgeNode.extract(ROOT_CONTEXT, { [FP_TRACEPARENT]: traceparent('1111111111111111'), traceparent: traceparent('2222222222222222') }, getter);
    expect(trace.getSpanContext(ctx)?.spanId).toBe('1111111111111111');
  });
  it('inyecta ambos solo hacia orígenes propios; hacia externos o destinos desconocidos no sale nada', () => {
    const exporter = new InMemorySpanExporter();
    const tracer = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }).getTracer('t');
    const inject = (attributes: Record<string, string | number> | undefined) => {
      const span = tracer.startSpan('c', { kind: SpanKind.CLIENT, attributes });
      const carrier: Record<string, string> = {};
      internalNode.inject(trace.setSpan(ROOT_CONTEXT, span), carrier, setter);
      span.end();
      return carrier;
    };
    const own = inject({ 'server.address': '127.0.0.1', 'server.port': 3100 });
    expect(Object.keys(own).sort()).toEqual(['traceparent', FP_TRACEPARENT].sort());
    expect(own[FP_TRACEPARENT]).toBe(own.traceparent);
    expect(inject({ 'server.address': 'booking.example.com', 'server.port': 443 })).toEqual({});
    expect(inject({ 'net.peer.name': 'stock.booking.example', 'net.peer.port': 50051 })).toEqual({});
    expect(inject(undefined)).toEqual({});
  });
  it('audit-58 H1: con la marca de supresión, inject no escribe nada aunque el destino esté en la lista; sin la marca no cambia', () => {
    const exporter = new InMemorySpanExporter();
    const tracer = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }).getTracer('t');
    const attributes = { 'server.address': '127.0.0.1', 'server.port': 3100 }; // origen propio (en la lista)
    const inject = () => {
      const span = tracer.startSpan('c', { kind: SpanKind.CLIENT, attributes });
      const carrier: Record<string, string> = {};
      // Igual que el SDK: el propagador recibe el contexto activo con el span CLIENT dentro.
      internalNode.inject(trace.setSpan(context.active(), span), carrier, setter);
      span.end();
      return carrier;
    };
    expect(Object.keys(inject()).sort()).toEqual(['traceparent', FP_TRACEPARENT].sort());
    expect(withoutTracePropagation(inject)).toEqual({});
    expect(withoutTracePropagation(() => withoutTracePropagation(inject))).toEqual({}); // anidada
    expect(Object.keys(inject()).sort()).toEqual(['traceparent', FP_TRACEPARENT].sort()); // la marca no se filtra fuera de fn
  });
  it('audit-58 H1: la supresión sobrevive a un await dentro de fn y devuelve el valor de fn', async () => {
    const tracer = new BasicTracerProvider({}).getTracer('t');
    const result = await withoutTracePropagation(async () => {
      await Promise.resolve();
      const span = tracer.startSpan('c', { kind: SpanKind.CLIENT, attributes: { 'server.address': '127.0.0.1', 'server.port': 3100 } });
      const carrier: Record<string, string> = {};
      internalNode.inject(trace.setSpan(context.active(), span), carrier, setter);
      span.end();
      return carrier;
    });
    expect(result).toEqual({});
  });
  it('sin baggage: ni se inyecta ni se extrae', () => {
    expect(internalNode.fields()).not.toContain('baggage');
    const ctx = internalNode.extract(ROOT_CONTEXT, { traceparent: traceparent('2222222222222222'), baggage: 'userId=alice' }, getter);
    expect(propagation.getBaggage(ctx)).toBeUndefined();
  });
});

describe('TEL-U4 registros con traza', () => {
  const tracer = new BasicTracerProvider().getTracer('t');
  const capture = () => { const lines: string[] = []; return { lines, logger: pino({ ...loggerOptions, base: { service: 'fp-test' } }, { write: (line: string) => { lines.push(line); } }) }; };

  it('con span activo: trace_id, span_id y trace_flags; sin span activo no hay campos de traza ni vacíos', () => {
    const { lines, logger } = capture();
    logger.info('sin span');
    const span = tracer.startSpan('s');
    context.with(trace.setSpan(context.active(), span), () => logger.info('con span'));
    span.end();
    const [plain, traced] = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(Object.keys(plain)).not.toEqual(expect.arrayContaining(['trace_id']));
    expect(traced).toMatchObject({ trace_id: span.spanContext().traceId, span_id: span.spanContext().spanId, trace_flags: '01' });
  });
  it('los campos logging.googleapis.com/* solo con TELEMETRY_TARGET=google', () => {
    const span = tracer.startSpan('s');
    const fields = (env: TelemetryEnv) => context.with(trace.setSpan(context.active(), span), () => traceLogFields(env));
    expect(fields({})).not.toHaveProperty('logging.googleapis.com/trace');
    expect(fields({ TELEMETRY_TARGET: 'lab', GOOGLE_CLOUD_PROJECT: 'p' })).not.toHaveProperty('logging.googleapis.com/trace');
    expect(fields({ TELEMETRY_TARGET: 'google', GOOGLE_CLOUD_PROJECT: 'mi-proyecto' })).toMatchObject({
      'logging.googleapis.com/trace': `projects/mi-proyecto/traces/${span.spanContext().traceId}`,
      'logging.googleapis.com/spanId': span.spanContext().spanId, 'logging.googleapis.com/trace_sampled': true
    });
    span.end();
  });
  it('agrega los campos del contrato sin quitar los actuales', () => {
    const { lines, logger } = capture();
    logger.info({ rpc: 'searchOffers', correlationId: 'c-1', ms: 12 }, 'rpc ok');
    expect(JSON.parse(lines[0])).toMatchObject({ rpc: 'searchOffers', correlationId: 'c-1', ms: 12, msg: 'rpc ok', service: 'fp-test', operation: 'searchOffers', correlation_id: 'c-1', latency_ms: 12 });
    expect(contractLogFields({ res: { statusCode: 404 }, responseTime: 7 }, 'fp-gateway')).toMatchObject({ status: 404, latency_ms: 7, service: 'fp-gateway' });
  });
  it('la redacción no cambia: los datos personales siguen censurados', () => {
    const { lines, logger } = capture();
    logger.info({ email: 'persona@example.com', ownerId: 'o-1', request: { passengers: [] }, sensitive: { ownerId: 'o-2' }, correlationId: 'c-2' }, 'x');
    const text = lines[0];
    expect(text).not.toMatch(/persona@example|o-1|o-2/);
    expect(REDACTED_LOG_PATHS).toContain('ownerId');
    expect(JSON.parse(text)).toMatchObject({ email: '[REDACTED]', ownerId: '[REDACTED]', correlation_id: 'c-2' });
  });
});
