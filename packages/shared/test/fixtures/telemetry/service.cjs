/* global __dirname, process, console */
// Proceso de prueba "servicio gRPC": servidor gRPC + Prisma real contra el Postgres local (cliente de pricing-service).
// Carga el .env del propio servicio sin imprimir valores (como su main.ts). Falla rápido si falta DATABASE_URL.
require('../../../dist/src/telemetry/start');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const grpc = require('@grpc/grpc-js');
const { probe } = require('./probe-definition.cjs');

const root = join(__dirname, '../../../../..');
const envFile = join(root, 'microservices/pricing-service/.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL es obligatoria (microservices/pricing-service/.env)'); process.exit(2); }
const { PrismaClient } = require(join(root, 'microservices/pricing-service/dist/infrastructure/persistence/prisma-client/client.js'));
const prisma = new PrismaClient();

const server = new grpc.Server();
server.addService(probe, {
  Query: (call, callback) => {
    // El valor sembrado viaja como PARÁMETRO de la consulta: no debe aparecer en ningún span.
    prisma.$queryRaw`select ${String(call.request.owner)}::text as owner, ${String(call.request.email)}::text as email`
      .then(() => callback(null, { ok: true })).catch(() => callback({ code: grpc.status.INTERNAL, message: 'db' }));
  }
});
server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (error, port) => {
  if (error) { console.error('bind falló'); process.exit(1); }
  console.log(JSON.stringify({ port }));
});
process.on('SIGTERM', () => { void prisma.$disconnect().finally(() => server.forceShutdown()); });
