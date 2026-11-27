// Raíz `scheduler.<tarea>` (F12d-1, T9): cada ejecución de una tarea del scheduler es una traza propia, sujeta a la tasa del sampler.
// Usa solo @opentelemetry/api: sin SDK registrado el tracer es no-op y la tarea se ejecuta igual.
import { context, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { SCHEDULER_SPAN_PREFIX } from './config';

export async function runSchedulerTask<T>(task: string, run: () => Promise<T>): Promise<T> {
  const span = trace.getTracer('fp-scheduler').startSpan(`${SCHEDULER_SPAN_PREFIX}${task}`, { kind: SpanKind.INTERNAL, attributes: { 'fp.task': task } }, ROOT_CONTEXT);
  try {
    return await context.with(trace.setSpan(ROOT_CONTEXT, span), run);
  } catch (error) {
    span.setAttribute('error.type', error instanceof Error ? error.name : 'Error');
    span.setStatus({ code: SpanStatusCode.ERROR });
    throw error;
  } finally {
    span.end();
  }
}
