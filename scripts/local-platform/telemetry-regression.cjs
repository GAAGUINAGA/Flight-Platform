#!/usr/bin/env node
/* global process, console, __dirname, setTimeout */
// Regresión con telemetría (F12d-1, checklist de cierre 3): corre suites de jest SIN cambiar aserciones, con el SDK precargado
// (TELEMETRY_TARGET=lab hacia el receptor OTLP falso de esta misma ejecución) o sin telemetría (--off).
//   node scripts/local-platform/telemetry-regression.cjs [--off] <argumentos de jest>
//   node scripts/local-platform/telemetry-regression.cjs platform/api-gateway microservices/esb-service
// Solo cuenta los spans recibidos; nunca imprime su contenido.
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { startReceiver } = require('./otlp-receiver.cjs');

const args = process.argv.slice(2);
const off = args[0] === '--off';
const jestArgs = (off ? args.slice(1) : args).concat(['--runInBand']);
const preload = join(__dirname, '..', '..', 'packages', 'shared', 'dist', 'src', 'telemetry', 'start.js');

async function main() {
  const receiver = off ? undefined : await startReceiver({ countOnly: true }); // solo cuenta: guardar los spans provocó el exit 134 (audit-60)
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(OTEL_|TELEMETRY_|FP_TRACE_)/.test(key)) delete env[key];
  if (receiver) {
    Object.assign(env, { TELEMETRY_TARGET: 'lab', OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${receiver.port}`, OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json', OTEL_SERVICE_NAME: 'fp-regression', NODE_OPTIONS: `${env.NODE_OPTIONS ?? ''} --require ${preload}`.trim() });
  }
  console.log(off ? 'Regresión SIN telemetría' : `Regresión CON telemetría (TELEMETRY_TARGET=lab → receptor falso 127.0.0.1:${receiver.port})`);
  const child = spawn(process.execPath, [join(__dirname, '..', '..', 'node_modules', 'jest', 'bin', 'jest.js'), ...jestArgs], { env, stdio: 'inherit', windowsHide: true });
  const code = await new Promise((resolve) => child.once('exit', resolve));
  if (receiver) { await new Promise((resolve) => setTimeout(resolve, 2500)); console.log(`Spans recibidos por el receptor falso: ${receiver.spanCount()} (peticiones OTLP: ${receiver.requests()})`); await receiver.close(); }
  process.exit(code ?? 1);
}
void main();
