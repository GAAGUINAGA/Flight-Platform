/* global require, process, console */
// Proceso de prueba "ESB": Express + cliente gRPC hacia el servicio. Una operación `fail` lanza una excepción con datos personales en el mensaje.
require('../../../dist/src/telemetry/start');
const { trace } = require('@opentelemetry/api');
const grpc = require('@grpc/grpc-js');
const express = require('express');
const { probe } = require('./probe-definition.cjs');

const Client = grpc.makeGenericClientConstructor(probe, 'Probe');
const client = new Client(process.env.SERVICE_ADDR, grpc.credentials.createInsecure());
const app = express();
app.use(express.json());
app.post('/internal/v1/operations/:operation', (request, response) => {
  const correlationId = String(request.header('x-correlation-id') ?? 'sin-correlacion');
  response.setHeader('X-Correlation-Id', correlationId);
  if (request.params.operation === 'fail') {
    const error = new Error(`entrada inválida: ${JSON.stringify(request.body)}`);
    trace.getActiveSpan()?.recordException(error);
    return response.status(500).json({ ok: false, correlationId });
  }
  const metadata = new grpc.Metadata(); metadata.set('x-correlation-id', correlationId);
  client.Query({ owner: request.body?.ownerId ?? 'o', email: request.body?.email ?? 'e' }, metadata, (error, reply) => {
    if (error) return response.status(502).json({ ok: false, correlationId });
    return response.json({ ok: true, correlationId, reply });
  });
});
const server = app.listen(0, '127.0.0.1', () => { console.log(JSON.stringify({ port: server.address().port })); });
