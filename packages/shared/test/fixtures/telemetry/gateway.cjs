/* global fetch, process, console */
// Proceso de prueba "Gateway" (borde): Express + fetch hacia el ESB. El arranque de telemetría es la primera sentencia.
require('../../../dist/src/telemetry/start');
const { randomUUID } = require('node:crypto');
const express = require('express');

const app = express();
app.use(express.json());
// F12d2 T7: Nest registra su middleware (`forRoutes('*')`) como `app.all('/{*path}', ...)`; esa capa no debe generar spans `request handler - /{*path}`.
app.all('/{*path}', (_request, _response, next) => { next(); });
app.get('/health', (_request, response) => { response.json({ status: 'ok' }); });
app.post('/api/v2/vuelos/bookings/:id', async (request, response) => {
  const correlationId = request.header('x-correlation-id') || randomUUID();
  response.setHeader('X-Correlation-Id', correlationId);
  const upstream = await fetch(`${process.env.ESB_URL}/internal/v1/operations/${request.query.op ?? 'reservas.crear'}?pnr=${request.params.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-correlation-id': correlationId, 'x-user-id': request.header('x-user-id') ?? '' },
    body: JSON.stringify(request.body)
  });
  response.status(upstream.status).json(await upstream.json());
});
app.get('/direct', (_request, response) => { response.json({ ok: true }); });
const server = app.listen(0, '127.0.0.1', () => { console.log(JSON.stringify({ port: server.address().port })); });
