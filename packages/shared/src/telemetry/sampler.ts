// Sampler (F12d-1, T4; diseño §4.7). Raíces: peticiones al 100 % (FP_TRACE_REQUEST_RATIO) y `scheduler.<tarea>` al 5 %
// (FP_TRACE_SCHEDULER_RATIO). Con padre válido (saltos internos y etapas hijas) sigue la decisión del padre (ParentBased).
// El borde nunca recibe un padre externo (el propagador lo descarta), así que la bandera entrante se ignora.
import { type Attributes, type Context, type Link, type SpanKind } from '@opentelemetry/api';
import { AlwaysOffSampler, AlwaysOnSampler, ParentBasedSampler, TraceIdRatioBasedSampler, type Sampler, type SamplingResult } from '@opentelemetry/sdk-trace-base';

import { SCHEDULER_SPAN_PREFIX } from './config';

class RootRatioSampler implements Sampler {
  private readonly request: Sampler;
  private readonly scheduler: Sampler;
  constructor(requestRatio: number, schedulerRatio: number) {
    this.request = requestRatio >= 1 ? new AlwaysOnSampler() : requestRatio <= 0 ? new AlwaysOffSampler() : new TraceIdRatioBasedSampler(requestRatio);
    this.scheduler = schedulerRatio >= 1 ? new AlwaysOnSampler() : schedulerRatio <= 0 ? new AlwaysOffSampler() : new TraceIdRatioBasedSampler(schedulerRatio);
  }
  shouldSample(context: Context, traceId: string, spanName: string, spanKind: SpanKind, attributes: Attributes, links: Link[]): SamplingResult {
    const sampler = spanName.startsWith(SCHEDULER_SPAN_PREFIX) ? this.scheduler : this.request;
    return sampler.shouldSample(context, traceId, spanName, spanKind, attributes, links);
  }
  toString(): string { return 'RootRatioSampler'; }
}

export function createFpSampler(requestRatio: number, schedulerRatio: number): Sampler {
  return new ParentBasedSampler({ root: new RootRatioSampler(requestRatio, schedulerRatio) });
}
