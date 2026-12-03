import process from 'node:process';
// SDK de trazas de OpenTelemetry (F12d-1, T1/T2). Solo se carga (require perezoso desde start.ts) cuando la telemetría está encendida.
// Instrumentaciones seleccionadas (§4.2); nunca getNodeAutoInstrumentations(). `amqplib` no se auto-instrumenta.
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { GraphQLInstrumentation } from '@opentelemetry/instrumentation-graphql';
import { GrpcInstrumentation } from '@opentelemetry/instrumentation-grpc';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { PrismaInstrumentation } from '@prisma/instrumentation';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import type { TelemetryConfig } from './config';
import { createOriginMatcher } from './origins';
import { AllowlistSpanProcessor, CATCH_ALL_ROUTE, EdgeSpanProcessor } from './processors';
import { FpPropagator } from './propagator';
import { createFpSampler } from './sampler';

const HEALTH = /^\/health/;
// Solo `prisma:client:operation` y `prisma:engine:db_query`; sin parámetros (la lista blanca elimina cualquier atributo de consulta).
const PRISMA_IGNORED = [/^prisma:(?!client:operation$|engine:db_query$)/];

export interface SdkHandle { provider: NodeTracerProvider; shutdown(): Promise<void>; forceFlush(): Promise<void> }

export function startSdk(config: TelemetryConfig): SdkHandle {
  // Convenciones semánticas estables de HTTP (http.request.method, http.route, http.response.status_code), las de la lista blanca (§4.6).
  process.env.OTEL_SEMCONV_STABILITY_OPT_IN ??= 'http';
  const isOwnOrigin = createOriginMatcher(config.propagateTo);
  const resource = resourceFromAttributes({
    'service.name': config.serviceName,
    ...(config.serviceVersion ? { 'service.version': config.serviceVersion } : {}),
    'deployment.environment.name': config.environment,
    ...(process.env.K_SERVICE ? { 'cloud.provider': 'gcp', 'cloud.platform': 'gcp_cloud_run' } : {})
  });
  const exporter = new OTLPTraceExporter({ url: `${config.endpoint.replace(/\/+$/, '')}/v1/traces`, timeoutMillis: 2000 });
  const batch = new BatchSpanProcessor(exporter, { scheduledDelayMillis: 1000, exportTimeoutMillis: 2000, maxQueueSize: 2048 });
  const provider = new NodeTracerProvider({
    resource,
    sampler: createFpSampler(config.requestRatio, config.schedulerRatio),
    spanProcessors: [new EdgeSpanProcessor(), new AllowlistSpanProcessor(batch, isOwnOrigin)]
  });
  provider.register({ propagator: new FpPropagator({ edge: config.edge, isOwnOrigin }) });
  registerInstrumentations({
    tracerProvider: provider,
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request) => HEALTH.test(request.url ?? ''),
        requireParentforOutgoingSpans: true,
        // fp.correlation_id: el X-Correlation-Id efectivo (el que la respuesta ya lleva); no se cambia.
        applyCustomAttributesOnSpan: (span, _request, response) => {
          const value = 'getHeader' in response ? (response as { getHeader(name: string): unknown }).getHeader('x-correlation-id') : undefined;
          if (typeof value === 'string' && value) span.setAttribute('fp.correlation_id', value);
        }
      }),
      // F12d2 T7: las capas comodín de Nest (`request handler - /{*path}`) no generan spans; solo la ruta plantilla real.
      new ExpressInstrumentation({ ignoreLayersType: ['middleware', 'router'] as never, ignoreLayers: [CATCH_ALL_ROUTE] }),
      new UndiciInstrumentation({ requireParentforSpans: true }),
      new GrpcInstrumentation({ ignoreGrpcMethods: ['Check', 'Watch'] }),
      new PrismaInstrumentation({ ignoreSpanTypes: PRISMA_IGNORED }),
      new GraphQLInstrumentation({ ignoreTrivialResolveSpans: true, mergeItems: true, depth: 1, allowValues: false }),
      new PinoInstrumentation()
    ]
  });
  return { provider, shutdown: () => provider.shutdown(), forceFlush: () => provider.forceFlush() };
}
