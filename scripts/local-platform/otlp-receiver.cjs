/* global Buffer, process, console */
// Receptor OTLP/HTTP JSON FALSO (F12d-1, ADR-F12d1-03). Sin Docker: recibe POST /v1/traces con OTEL_EXPORTER_OTLP_PROTOCOL=http/json,
// aplana los spans y, con --out, los agrega a un archivo JSON-lines para buscar datos personales después de un recorrido.
//   node scripts/local-platform/otlp-receiver.cjs --port 4318 --out .local/telemetry-spans.jsonl
// Solo 127.0.0.1. Nunca imprime el contenido de los spans.
const http = require('node:http');
const { appendFileSync } = require('node:fs');

const anyValue = (value) => {
  if (!value) return undefined;
  if ('stringValue' in value) return value.stringValue;
  if ('intValue' in value) return Number(value.intValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('boolValue' in value) return value.boolValue;
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(anyValue);
  return undefined;
};
const attributes = (list) => Object.fromEntries((list ?? []).map((item) => [item.key, anyValue(item.value)]));

function flatten(payload) {
  const spans = [];
  for (const resourceSpans of payload.resourceSpans ?? []) {
    const resource = attributes(resourceSpans.resource?.attributes);
    for (const scopeSpans of resourceSpans.scopeSpans ?? []) {
      for (const span of scopeSpans.spans ?? []) {
        spans.push({
          service: resource['service.name'], resource, traceId: span.traceId, spanId: span.spanId, parentSpanId: span.parentSpanId || undefined,
          name: span.name, kind: span.kind, attrs: attributes(span.attributes), status: span.status ?? {},
          links: (span.links ?? []).map((link) => ({ traceId: link.traceId, spanId: link.spanId })),
          events: (span.events ?? []).map((event) => ({ name: event.name, attrs: attributes(event.attributes) })),
          start: span.startTimeUnixNano, end: span.endTimeUnixNano
        });
      }
    }
  }
  return spans;
}

/** @returns {Promise<{ port: number, spans: () => object[], raw: () => string[], requests: () => number, clear: () => void, close: () => Promise<void> }>} */
function startReceiver({ port = 0, host = '127.0.0.1', out, countOnly = false } = {}) {
  // countOnly (audit-60 H2): solo cuenta los spans; no guarda ni el texto ni los spans (el receptor que guardaba los spans provocó el exit 134).
  const spans = []; const raw = []; let requests = 0; let counted = 0;
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      requests += 1;
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        if (request.method === 'POST' && request.url === '/v1/traces') {
          const flat = flatten(JSON.parse(text)); counted += flat.length;
          if (!countOnly) {
            raw.push(text); spans.push(...flat);
            if (out) for (const span of flat) appendFileSync(out, `${JSON.stringify(span)}\n`);
          }
        }
        response.writeHead(200, { 'content-type': 'application/json' }); response.end('{}');
      } catch { response.writeHead(400); response.end(); }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({
      port: server.address().port, spanCount: () => counted, spans: () => [...spans], raw: () => [...raw], requests: () => requests, clear: () => { spans.length = 0; raw.length = 0; },
      close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); })
    }));
  });
}

module.exports = { startReceiver, flatten };

if (require.main === module) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
  startReceiver({ port: Number(option('--port', '4318')), out: option('--out') }).then((receiver) => {
    console.log(`Receptor OTLP falso en http://127.0.0.1:${receiver.port} (solo 127.0.0.1; Ctrl+C para detener)`);
    const stop = () => { void receiver.close().then(() => process.exit(0)); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  }, (error) => { console.error(`No se pudo iniciar el receptor: ${error.code ?? 'error'}`); process.exit(1); });
}
