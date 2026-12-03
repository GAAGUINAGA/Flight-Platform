/* global afterAll, __dirname, require */
// Captura opcional de respuestas de las suites reales del Gateway (F12d1, audit-60 H2, TEL-I4; ADR-F12d1-06).
// Solo código de pruebas: se carga con `jest --setupFilesAfterEnv <este archivo>` desde scripts/local-platform/telemetry-parity.cjs.
// Sin FP_RESPONSE_CAPTURE no hace nada. Con la variable escribe una línea JSONL por respuesta de supertest (la única vía HTTP común de
// las 23 suites): suite, prueba, orden, método, ruta plantilla (del OpenAPI), estado, TODAS las cabeceras (nombre y valor) y el cuerpo.
// Los secretos no se omiten: se sustituyen por su forma (`<bearer>`, `<jwt>`, `<secret>`).
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { appendFileSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { URL } from 'node:url';
import { expect } from '@jest/globals';
import { parse } from 'yaml';
import { openApiAdminSpecPath, openApiSpecPath, openApiV2SpecPath } from '../../src/openapi-path';

interface SupertestResponse { status: number; headers: Record<string, unknown>; text?: string; body?: unknown }
interface SupertestTest { method: string; url: string }
type AssertFn = (this: SupertestTest, resError: unknown, res: SupertestResponse, fn: unknown) => unknown;

const target = process.env.FP_RESPONSE_CAPTURE;

const SECRET_HEADERS = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-webhook-signature|x-internal-key)$/i;
const SECRET_FIELD = /(token|secret|signature|password|authorization|api[-_]?key|internal[-_]?key)/i;
const JWT = /^[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}$/;

/** Forma del secreto, nunca su valor. */
function shapeOf(value: string, name = ''): string {
  if (/^bearer\s/i.test(value)) return '<bearer>';
  if (/^basic\s/i.test(value)) return '<basic>';
  if (JWT.test(value)) return '<jwt>';
  return /signature/i.test(name) ? '<signature>' : '<secret>';
}
function redactBody(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => redactBody(item, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, redactBody(inner, name)]));
  if (typeof value === 'string' && (SECRET_FIELD.test(key) || JWT.test(value) || /^bearer\s/i.test(value))) return shapeOf(value, key);
  return value;
}

interface Template { regex: RegExp; template: string }
let templates: Template[] | undefined;
function loadTemplates(): Template[] {
  if (templates) return templates;
  templates = [];
  for (const path of [openApiSpecPath(), openApiV2SpecPath(), openApiAdminSpecPath()]) {
    const spec = parse(readFileSync(path, 'utf8')) as { servers?: Array<{ url?: string }>; paths?: Record<string, unknown> };
    const prefixes = new Set<string>(['']);
    for (const server of spec.servers ?? []) {
      const url = server.url ?? '';
      try { prefixes.add(url.startsWith('/') ? url : new URL(url).pathname.replace(/\/$/, '')); } catch { /* servidor con variables: se ignora */ }
    }
    for (const route of Object.keys(spec.paths ?? {})) {
      const body = route.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[^}]+\}/g, '[^/]+');
      for (const prefix of prefixes) templates.push({ regex: new RegExp(`^${prefix.replace(/[.*+?^$()|[\]\\]/g, '\\$&')}${body}/?$`), template: `${prefix}${route}` });
    }
  }
  // Las rutas más específicas (más literales) primero.
  templates.sort((left, right) => right.template.replace(/\{[^}]+\}/g, '').length - left.template.replace(/\{[^}]+\}/g, '').length);
  return templates;
}
function templateFor(path: string): string {
  return loadTemplates().find((item) => item.regex.test(path))?.template
    ?? path.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{uuid}').replace(/\/[A-Z0-9-]*\d[A-Z0-9-]*(?=\/|$)/g, '/{id}');
}

let order = 0;
const ROOT = resolve(__dirname, '..', '..', '..', '..');

type StartedTest = SupertestTest & { __fp?: { order: number; test: string } };

function record(test: StartedTest, res: SupertestResponse): void {
  const state = expect.getState();
  const url = new URL(test.url, 'http://local');
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(res.headers ?? {})) {
    const text = Array.isArray(value) ? value.join(', ') : String(value);
    headers[name.toLowerCase()] = SECRET_HEADERS.test(name) ? shapeOf(text, name) : text;
  }
  let body: unknown = res.body;
  if ((body === undefined || (typeof body === 'object' && body !== null && Object.keys(body).length === 0)) && res.text) {
    try { body = JSON.parse(res.text) as unknown; } catch { body = res.text; }
  }
  const line: Record<string, unknown> = {
    // `order` y `test` se fijan al EMPEZAR la petición: las concurrentes terminan en cualquier orden, el orden de salida no es estable.
    kind: 'response', suite: relative(ROOT, state.testPath ?? '').replace(/\\/g, '/'), test: test.__fp?.test ?? state.currentTestName ?? '', order: test.__fp?.order ?? ++order,
    method: test.method, path: templateFor(url.pathname), query: [...url.searchParams.keys()].sort(), status: res.status, headers, body: redactBody(body),
    // Bytes del cuerpo CRUDO (antes de la redacción): el comparador exige que `content-length` coincida con ellos en cada modo (audit-61 H3).
    bodyBytes: typeof res.text === 'string' ? Buffer.byteLength(res.text, 'utf8') : Buffer.isBuffer(res.body) ? res.body.length : 0
  };
  // Control negativo (solo pruebas; solo con la telemetría encendida): altera la CAPTURA, no el Gateway. El comparador debe fallar.
  if (process.env.TELEMETRY_TARGET === 'lab' && process.env.FP_PARITY_NEGATIVE_CONTROL) {
    const kind = process.env.FP_PARITY_NEGATIVE_CONTROL;
    if (kind === 'header') (line.headers as Record<string, string>)['x-parity-negative-control'] = '1';
    if (kind === 'body' && line.body && typeof line.body === 'object') (line.body as Record<string, unknown>).parityNegativeControl = true;
  }
  appendFileSync(target as string, `${JSON.stringify(line)}\n`);
}

// Los fixtures de las suites sortean números de vuelo, rutas y minutos con `randomInt`. Con FP_PARITY_SEED (solo pruebas; misma semilla en ambos
// modos) esas decisiones se vuelven reproducibles por suite, de modo que dos corridas comparten el mismo conjunto de datos y el orden de las
// listas paginadas. Los UUID/IDs que genera el servidor siguen siendo distintos y los cubre la normalización (ADR-F12d1-06, R-S1).
function seedRandomInt(seed: string, suite: string): void {
  let state = 2166136261;
  for (const char of `${seed}|${suite}`) { state ^= char.charCodeAt(0); state = Math.imul(state, 16777619); }
  const stream = (start: number) => { let s = start; return (): number => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  // Dos flujos independientes: la cantidad de UUID que genera el servidor no debe desplazar los sorteos de los fixtures.
  const next = stream(state); const nextUuid = stream(state ^ 0x5bd1e995);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const crypto = require('node:crypto') as { randomInt: (...args: unknown[]) => number };
  crypto.randomInt = (...args: unknown[]): number => { const [min, max] = args.length >= 2 && typeof args[1] === 'number' ? [args[0] as number, args[1]] : [0, args[0] as number]; return min + Math.floor(next() * (max - min)); };
  // Los UUID también se sortean por suite (desempate de listas ordenadas por id). Misma forma v4 que `randomUUID`.
  const hex = (): string => Math.floor(nextUuid() * 4294967296).toString(16).padStart(8, '0');
  (crypto as unknown as { randomUUID: () => string }).randomUUID = (): string => { const a = hex(); const b = hex(); const c = hex(); return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-${'89ab'[parseInt(c[0], 16) & 3]}${c.slice(1, 4)}-${c.slice(4)}${hex()}`; };
}

if (target) {
  if (process.env.FP_PARITY_SEED) seedRandomInt(process.env.FP_PARITY_SEED, relative(ROOT, expect.getState().testPath ?? ''));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SupertestTestClass = require('supertest/lib/test') as { prototype: { assert: AssertFn } };
  const original = SupertestTestClass.prototype.assert;
  const proto = SupertestTestClass.prototype as unknown as { end: (this: StartedTest, ...args: unknown[]) => unknown };
  const originalEnd = proto.end;
  proto.end = function (this: StartedTest, ...args: unknown[]) {
    if (!this.__fp) this.__fp = { order: ++order, test: expect.getState().currentTestName ?? '' };
    return originalEnd.apply(this, args);
  };
  SupertestTestClass.prototype.assert = function (this: SupertestTest, resError: unknown, res: SupertestResponse, fn: unknown) {
    if (res) { try { record(this, res); } catch (error) { process.stderr.write(`response-capture: ${(error as Error).name}\n`); } }
    return original.call(this, resError, res, fn);
  };
  afterAll(() => {
    // Pico de memoria por suite (lo agrega el comparador por grupo).
    const usage = process.memoryUsage();
    appendFileSync(target, `${JSON.stringify({ kind: 'memory', suite: relative(ROOT, expect.getState().testPath ?? '').replace(/\\/g, '/'), heapUsedMb: Math.round(usage.heapUsed / 1048576), rssMb: Math.round(usage.rss / 1048576) })}\n`);
  });
}
