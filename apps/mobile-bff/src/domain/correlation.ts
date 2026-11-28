/** Identificadores de correlación y traza (diseño §2.7 «Telemetría y F12d»). Funciones puras: se validan, no se inventan (salvo el correlationId). */
const CORRELATION = /^[A-Za-z0-9._-]{1,100}$/;
const FINGERPRINT = /^[A-Za-z0-9._:-]{8,128}$/;
const TRACEPARENT = /^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;
const TRACESTATE = /^[\x20-\x7e]{1,512}$/;

export const isSafeCorrelationId = (value: string | undefined): value is string => value !== undefined && CORRELATION.test(value);
export const isSafeFingerprint = (value: string | undefined): value is string => value !== undefined && FINGERPRINT.test(value);
/** W3C Trace Context: versión distinta de `ff` e ids que no sean todo ceros. */
export function isValidTraceparent(value: string | undefined): value is string {
  if (value === undefined || !TRACEPARENT.test(value)) return false;
  const [version, traceId, spanId] = value.split('-');
  return version !== 'ff' && !/^0+$/.test(traceId) && !/^0+$/.test(spanId);
}
/** `tracestate` solo acompaña a un `traceparent` válido. */
export const isValidTracestate = (value: string | undefined): value is string => value !== undefined && TRACESTATE.test(value);
export const traceIdOf = (traceparent: string | undefined): string | undefined => (isValidTraceparent(traceparent) ? traceparent.split('-')[1] : undefined);
export const spanIdOf = (traceparent: string | undefined): string | undefined => (isValidTraceparent(traceparent) ? traceparent.split('-')[2] : undefined);
