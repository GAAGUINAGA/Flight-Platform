/* global require, console */
// TEL-I7: con el exportador caído, el cierre ordenado no supera su tope. Crea spans, mide shutdownTelemetry() e imprime los ms.
require('../../../dist/src/telemetry/start');
const { trace } = require('@opentelemetry/api');
const { shutdownTelemetry } = require('../../../dist/src/telemetry/runtime');

const tracer = trace.getTracer('flush');
for (let index = 0; index < 50; index += 1) tracer.startSpan(`span-${index}`).end();
const started = Date.now();
void shutdownTelemetry().then(() => { console.log(JSON.stringify({ port: 0, shutdownMs: Date.now() - started })); });
