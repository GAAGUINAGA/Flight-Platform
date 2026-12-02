#!/usr/bin/env node
/* global process, console, __dirname, setTimeout */
// TEL-I4 (F12d1, audit-60 H2; ADR-F12d1-06): paridad REAL de respuestas del Gateway v1/v2 con la telemetría apagada y encendida.
// Corre las 23 suites reales (RUN_GATEWAY_REAL=true) por GRUPOS, una vez apagada y otra con TELEMETRY_TARGET=lab hacia un receptor OTLP falso
// que solo CUENTA spans; captura cada respuesta (estado, todas las cabeceras, cuerpo) y las compara una a una tras la normalización de lista cerrada.
// Requiere Postgres y RabbitMQ locales arriba y el build previo (`npm run build -w @flight-platform/shared` y del Gateway).
//   node scripts/local-platform/telemetry-parity.cjs                          # los 3 grupos, apagada y encendida
//   node scripts/local-platform/telemetry-parity.cjs --groups 1,3             # solo algunos grupos
//   node scripts/local-platform/telemetry-parity.cjs --negative-control header   # control negativo (debe FALLAR); también `body`
//   node scripts/local-platform/telemetry-parity.cjs --compare <dirApagada> <dirEncendida>  # solo comparar capturas existentes
// Sale con 0 si todo es igual y 1 en el primer diff (suite, prueba, campo). No imprime spans ni secretos.
const { spawn } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { startReceiver } = require('./otlp-receiver.cjs');
const { compareResponses, forbiddenHeaders, createStats, createRenamer, applyTicketsClass, stripTickets } = require('./response-normalize.cjs');

const root = resolve(__dirname, '..', '..');
const E = 'platform/api-gateway/test/e2e';
const GROUPS = {
  1: [`${E}/real-stack.e2e.spec.ts`, `${E}/webhook-emitters.e2e.spec.ts`, ...['b-observations', 'booking-checked-in-panel', 'c-latency', 'c-multi-offers', 'cabin-purchase', 'd-checked-in'].map((n) => `${E}/v2/${n}.e2e.spec.ts`)],
  2: ['e-no-booking', 'f3-auth-before-validation', 'held-seats', 'local-platform', 'p1-security', 'p2-booking', 'p2-shopping', 'p3-booking-events-auth'].map((n) => `${E}/v2/${n}.e2e.spec.ts`),
  3: ['p3-events', 'p4-postsale', 'p5-stock', 'p6-operations', 'pagination', 'seat-taken', 'web-channel'].map((n) => `${E}/v2/${n}.e2e.spec.ts`)
};

const args = process.argv.slice(2);
const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };

function readCapture(file) {
  const responses = []; const memory = [];
  if (!existsSync(file)) return { responses, memory };
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    const item = JSON.parse(line);
    (item.kind === 'memory' ? memory : responses).push(item);
  }
  // Las suites van en secuencia; dentro de cada una se ordena por el orden de INICIO de la petición (el de salida depende de quién termina antes).
  // Jest reordena los archivos según su duración previa: las suites se alinean por nombre, no por el orden en que corrieron.
  const rank = new Map([...new Set(responses.map((item) => item.suite))].sort().map((name, index) => [name, index]));
  responses.sort((a, b) => rank.get(a.suite) - rank.get(b.suite) || a.order - b.order);
  return { responses, memory };
}

async function runJest(group, mode, dir, negativeControl) {
  const capture = join(dir, `grupo${group}-${mode}.jsonl`);
  rmSync(capture, { force: true });
  // --baseline: el "encendido" se corre SIN telemetría (apagada contra apagada) para medir el ruido propio de las suites.
  const receiver = mode === 'on' && !args.includes('--baseline') ? await startReceiver({ countOnly: true }) : undefined;
  const env = { ...process.env, RUN_GATEWAY_REAL: 'true', FP_RESPONSE_CAPTURE: capture, FP_PARITY_SEED: 'tel-i4' };
  for (const key of Object.keys(env)) if (/^(OTEL_|TELEMETRY_|FP_TRACE_|FP_PARITY_)/.test(key)) delete env[key];
  const heap = env.NODE_OPTIONS?.includes('max-old-space-size') ? env.NODE_OPTIONS : `${env.NODE_OPTIONS ?? ''} --max-old-space-size=1536`.trim();
  env.NODE_OPTIONS = heap;
  if (receiver) {
    const preload = join(root, 'packages', 'shared', 'dist', 'src', 'telemetry', 'start.js');
    Object.assign(env, { TELEMETRY_TARGET: 'lab', OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${receiver.port}`, OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json', OTEL_SERVICE_NAME: 'fp-parity', NODE_OPTIONS: `${heap} --require ${preload}` });
    if (negativeControl) env.FP_PARITY_NEGATIVE_CONTROL = negativeControl;
  }
  const jestArgs = [join(root, 'node_modules', 'jest', 'bin', 'jest.js'), '--runInBand', '--logHeapUsage', ...GROUPS[group], `--setupFilesAfterEnv=${join(root, E, 'response-capture.ts')}`];
  console.log(`\n== Grupo ${group} · ${receiver ? `CON telemetría (lab → receptor falso 127.0.0.1:${receiver.port}, solo cuenta)` : 'SIN telemetría'} · ${GROUPS[group].length} suites`);
  const child = spawn(process.execPath, jestArgs, { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  const code = await new Promise((done) => child.once('exit', done));
  let spans = 0;
  if (receiver) { await new Promise((done) => setTimeout(done, 2500)); spans = receiver.spanCount(); await receiver.close(); }
  return { capture, code, spans };
}

function compareGroup(group, offFile, onFile, stats) {
  const off = readCapture(offFile); const on = readCapture(onFile);
  const peak = (items) => ({ heapMb: Math.max(0, ...items.map((i) => i.heapUsedMb)), rssMb: Math.max(0, ...items.map((i) => i.rssMb)) });
  const summary = { group, off: off.responses.length, on: on.responses.length, memoryOff: peak(off.memory), memoryOn: peak(on.memory) };
  if (off.responses.length === 0) return { summary, failure: { field: `la captura apagada del grupo ${group} está vacía (¿corrió la suite real?)` } };
  if (off.responses.length !== on.responses.length) return { summary, failure: { field: `número de respuestas: apagada ${off.responses.length} vs encendida ${on.responses.length}` } };
  const exclusion = applyTicketsClass(off.responses, on.responses);
  summary.ticketsClass = { checked: exclusion.checked, cases: exclusion.cases };
  if (exclusion.failure) return { summary, failure: exclusion.failure };
  const ctxOff = { stats, renamer: createRenamer() }; const ctxOn = { stats, renamer: createRenamer() };
  let suite;
  for (let index = 0; index < off.responses.length; index += 1) {
    if (off.responses[index].suite !== suite) { suite = off.responses[index].suite; ctxOff.renamer.reset(); ctxOn.renamer.reset(); }
    const forbidden = forbiddenHeaders(on.responses[index]);
    if (forbidden.length) return { summary, failure: { suite: on.responses[index].suite, test: on.responses[index].test, order: on.responses[index].order, field: `cabeceras de traza en la respuesta encendida: ${forbidden.join(', ')}` } };
    // Exclusión de clase X-2 (ADR-F12d1-06): solo el campo `tickets` de POST /flights/v1/bookings; lo demás de esa respuesta se compara normal.
    const pair = exclusion.strip.has(index) ? [stripTickets(off.responses[index]), stripTickets(on.responses[index])] : [off.responses[index], on.responses[index]];
    const diff = compareResponses(pair[0], pair[1], ctxOff, ctxOn);
    if (diff && args.includes('--all-diffs')) {
      // Solo para afinar la lista cerrada: agrupa los diffs distintos y sigue (el modo normal se detiene en el primero).
      const key = `${diff.suite.split('/').pop()} | …${(diff.test ?? '').slice(-70)} | ${diff.request} | ${diff.field.replace(/\.\d+/g, '.*')} | ${JSON.stringify(diff.off)?.slice(0, 40)} → ${JSON.stringify(diff.on)?.slice(0, 40)}`;
      summary.diffs = summary.diffs ?? new Map(); summary.diffs.set(key, (summary.diffs.get(key) ?? 0) + 1);
      ctxOff.renamer.reset(); ctxOn.renamer.reset(); // tras un diff los nombres pueden desfasarse; se reinicia por suite
      continue;
    }
    if (diff) return { summary, failure: diff };
  }
  if (summary.diffs?.size) return { summary, failure: { field: `${summary.diffs.size} diferencias distintas (modo --all-diffs)` } };
  return { summary };
}

function report(results, stats) {
  console.log('\n== Resultado de la paridad (respuestas comparadas por grupo, igual número en ambos modos)');
  for (const { summary, spans, failure } of results) {
    console.log(`Grupo ${summary.group}: apagada ${summary.off} · encendida ${summary.on} respuestas${spans === undefined ? '' : ` · spans contados ${spans}`} · pico de memoria heap/rss MB: apagada ${summary.memoryOff.heapMb}/${summary.memoryOff.rssMb} · encendida ${summary.memoryOn.heapMb}/${summary.memoryOn.rssMb}${failure ? ' · ✘' : ' · ✔'}`);
  }
  console.log(`Reglas de normalización aplicadas (cuenta): ${JSON.stringify(Object.fromEntries(stats))}`);
  const checked = results.reduce((sum, { summary }) => sum + (summary.ticketsClass?.checked ?? 0), 0);
  const cases = results.flatMap(({ summary }) => (summary.ticketsClass?.cases ?? []).map((item) => ({ group: summary.group, ...item })));
  console.log(`Exclusión de clase X-2 (campo tickets de POST /flights/v1/bookings): ${checked} respuestas evaluadas, ${cases.length} con tickets distinto entre modos`);
  for (const item of cases) console.log(`  grupo ${item.group} · ${item.suite.split('/').pop()} · «${item.test.slice(-60)}» · ordinal ${item.ordinal} (respuesta #${item.orderOff} apagada / #${item.orderOn} encendida) · verificación compensatoria (boleto ISSUED en la lectura posterior, apagada y encendida) ✔`);
  for (const { summary } of results) for (const [key, count] of summary.diffs ?? []) console.log(`  diff x${count}: ${key}`);
  const failures = results.filter((r) => r.failure);
  for (const failed of failures) {
    const f = failed.failure;
    console.error(`\n✘ PARIDAD ROTA — grupo ${failed.summary.group}\n  suite: ${f.suite ?? '-'}\n  prueba: ${f.test ?? '-'} (respuesta #${f.order ?? '-'}; ${f.request ?? ''})\n  campo: ${f.field}\n  apagada: ${JSON.stringify(f.off)?.slice(0, 300)}\n  encendida: ${JSON.stringify(f.on)?.slice(0, 300)}`);
  }
  if (failures.length) { console.error(`\n${failures.length} grupo(s) con diferencias: ${failures.map((r) => r.summary.group).join(', ')}`); return 1; }
  console.log('\n✔ Paridad: estado, cabeceras (nombres completos) y cuerpo iguales respuesta por respuesta; sin cabeceras de traza en el modo encendido.');
  return 0;
}

async function main() {
  const stats = createStats();
  if (args[0] === '--compare') {
    const results = [1, 2, 3].filter((g) => existsSync(join(args[1], `grupo${g}-off.jsonl`))).map((g) => compareGroup(g, join(args[1], `grupo${g}-off.jsonl`), join(args[2], `grupo${g}-on.jsonl`), stats));
    process.exit(report(results, stats));
  }
  const groups = (option('--groups') ?? '1,2,3').split(',').map(Number);
  const negativeControl = option('--negative-control');
  if (negativeControl && !['header', 'body'].includes(negativeControl)) { console.error('--negative-control admite header o body'); process.exit(2); }
  const dir = join(root, '.local', 'telemetry-parity', new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(dir, { recursive: true });
  console.log(`Capturas en ${dir}${negativeControl ? ` · CONTROL NEGATIVO (${negativeControl}) activo en el modo encendido` : ''}`);
  const results = [];
  for (const group of groups) {
    // Una corrida pesada a la vez: apagada y luego encendida, secuencial.
    const off = await runJest(group, 'off', dir);
    const on = await runJest(group, 'on', dir, negativeControl);
    if (off.code !== 0 || on.code !== 0) { console.error(`\n✘ Las suites del grupo ${group} no pasaron (jest apagada=${off.code}, encendida=${on.code}); la paridad no es evaluable.`); process.exit(1); }
    const result = compareGroup(group, off.capture, on.capture, stats); result.spans = on.spans; results.push(result);
    // Sin `break`: se recorren los tres grupos aunque uno falle y `report` lista todas las diferencias al final.
  }
  process.exit(report(results, stats));
}
void main();
