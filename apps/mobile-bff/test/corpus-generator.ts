/* global __dirname */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { contractValidator } from '../src/infrastructure/contract-validator';
import { CONTRACT_RESPONSES, CONTRACT_SCHEMAS } from '../src/infrastructure/contract-schemas';

/**
 * Corpus de compatibilidad entre lenguajes (auditoría MOVIL #6, decisión 2): cuerpos que el validador de salida ACEPTA, por operación y estado, generados de forma
 * DETERMINISTA (semilla fija) desde el propio esquema del contrato: los ejemplos, instancias mínimas y máximas, un barrido de valores límite por campo y un recorrido
 * aleatorio con semilla. Lo escribe `UPDATE_CORPUS=1 npx jest test/corpus.test.ts` en `contracts/mobile/corpus/`; jest exige que coincida con lo que se genera ahora y
 * xUnit deserializa TODO el corpus con los DTO de la app.
 */
export const SEED = 20261207;
const ROOT = join(__dirname, '..', '..', '..', 'contracts', 'mobile');
export const CORPUS_DIR = join(ROOT, 'corpus');
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
interface Node { type?: string; nullable?: boolean; enum?: Json[]; properties?: Record<string, Node>; required?: string[]; items?: Node; $ref?: string; minimum?: number; maximum?: number; minItems?: number; maxItems?: number; maxLength?: number; minLength?: number; format?: string; pattern?: string }
export interface CorpusCase { name: string; status: number; body: Json }
export interface CorpusFile { operationId: string; operation: string; cases: CorpusCase[] }

const schemas = CONTRACT_SCHEMAS.components.schemas as Record<string, Node>;
const resolve = (node: Node): { node: Node; ref: string | undefined } => { let ref: string | undefined; let current = node; while (current.$ref) { ref = current.$ref.split('/').pop(); current = schemas[ref!]; } return { node: current, ref }; };

function prng(seed: number): () => number { let state = seed >>> 0; return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; }; }

const TIMESTAMPS = ['2027-01-10T10:00:00-05:00', '2027-01-10T10:00:00Z', '2027-01-10T23:59:59.9999999+14:00', '2000-01-01T00:00:00-14:00', '2099-12-31T23:59:59.1Z', '2028-02-29T12:30:00+05:30', '2027-01-11T03:00:00Z', '2027-01-09T23:30:00Z', '2027-01-23T01:30:00.000Z'];
const POOLS: Record<string, Json[]> = {
  IataCode: ['UIO', 'GYE', 'AAA', 'ZZZ'], CurrencyCode: ['USD', 'EUR', 'XXX'], Amount: ['0', '0.0', '0.00', '1', '99.99', '120.5', '999999999999', '999999999999.9999', '0.0001'],
  CalendarDate: ['2000-01-01', '2099-12-31', '2028-02-29', '2027-01-10'], Timestamp: TIMESTAMPS, FlightNumber: ['GA1', 'GA1234', 'A1B2', 'AB123', 'ABC1'], CarrierCode: ['GA', 'AV', 'LA1', '00', 'A1']
};
const TEXTS: Json[] = ['', 'x', 'Ñandú ✈ "q" \\ \n\t', 'emoji 😀'];
/**
 * Valores HOSTILES por tipo: el validador debe RECHAZARLOS y por eso no llegan al corpus. Si una regresión del esquema (un patrón quitado, un límite borrado) los dejara pasar,
 * entran al corpus y la prueba xUnit —que lee todo con los DTO de la app— o la comparación del archivo lo detectan.
 */
const HOSTILE: Record<string, Json[]> = {
  Timestamp: ['2027-01-10t10:00:00-05:00', '2027-01-10T10:00:00z', '2027-01-10T10:00:00', '2027-01-10T10:00:00+23:00', '2027-01-10T24:00:00Z', '2016-12-31T23:59:60Z', '9999-12-31T23:59:59-05:00', '2027-01-10T10:00:00.12345678Z', '2027-01-10 10:00:00Z', '2027-02-31T10:00:00Z', '2027-01-10T10:00:00-0500', 'ayer'],
  Amount: ['abc', '', '1e3', '-5', '12,50', '1.23456', '.5', '5.', '0x10', ' 1.00', '１２３', '1'.repeat(13)],
  CalendarDate: ['2027-02-31', '2027-1-1', '9999-01-01', '2027-01-10T00:00:00Z', 'hoy'], CurrencyCode: ['usd', 'US', 'USDD', '123', 'U$D'], IataCode: ['uio', 'UI', 'UI1', 'UIOO'], FlightNumber: ['ga101', 'GA', '101', 'GA12345'], CarrierCode: ['g', 'ga', 'GAAA', 'G-']
};
const GENERIC_HOSTILE: Json[] = ['abc', 1.5, -1, 2147483648, true, {}, [], 'GOLD'];

/** Valores límite que el esquema admite en una hoja (el validador decide después cuáles se aceptan de verdad). */
function candidates(raw: Node): Json[] {
  const { node, ref } = resolve(raw); const out: Json[] = [];
  if (node.nullable) out.push(null);
  if (node.enum) out.push(...node.enum);
  else if (node.type === 'boolean') out.push(true, false);
  else if (node.type === 'integer') { const lo = node.minimum ?? 0; const hi = node.maximum ?? lo + 10; out.push(lo, hi, Math.floor((lo + hi) / 2)); }
  else if (node.type === 'string') {
    if (ref && POOLS[ref]) out.push(...POOLS[ref]);
    else { out.push(...TEXTS); if (node.maxLength) out.push('a'.repeat(node.maxLength)); if (node.minLength) out.push('a'.repeat(node.minLength)); }
  }
  out.push(...(ref && HOSTILE[ref] ? HOSTILE[ref] : []), ...GENERIC_HOSTILE);
  if (node.type === 'integer') out.push((node.minimum ?? 0) - 1, (node.maximum ?? 10) + 1);
  if (node.type === 'string' && node.maxLength) out.push('a'.repeat(node.maxLength + 1));
  return [...new Set(out.map((value) => JSON.stringify(value)))].map((text) => JSON.parse(text) as Json);
}

/** Una instancia del esquema: `min` solo con los obligatorios, `max` con todas las propiedades. Elige valores de las listas con el generador con semilla. */
function sample(raw: Node, mode: 'min' | 'max', random: () => number, depth = 0): Json {
  const { node } = resolve(raw);
  const options = candidates(raw).filter((value) => value !== null || mode === 'max');
  if (node.type === 'object') {
    const out: Record<string, Json> = {};
    for (const [key, child] of Object.entries(node.properties ?? {})) if (mode === 'max' || (node.required ?? []).includes(key)) out[key] = sample(child, mode, random, depth + 1);
    return out;
  }
  if (node.type === 'array') {
    const count = Math.min(node.maxItems ?? 2, Math.max(node.minItems ?? 0, mode === 'max' ? 2 : 1), depth > 3 ? 1 : 2);
    return Array.from({ length: count }, () => sample(node.items!, mode, random, depth + 1));
  }
  return options.length === 0 ? null : options[Math.floor(random() * options.length)];
}

interface Leaf { path: Array<string | number>; node: Node; key: string }
function leaves(value: Json, raw: Node, path: Array<string | number> = [], out: Leaf[] = []): Leaf[] {
  const { node } = resolve(raw);
  if (node.type === 'object' && typeof value === 'object' && value !== null && !Array.isArray(value)) { for (const [key, child] of Object.entries(node.properties ?? {})) if (key in value) leaves(value[key], child, [...path, key], out); }
  else if (node.type === 'array' && Array.isArray(value)) value.forEach((entry, index) => leaves(entry, node.items!, [...path, index], out));
  else out.push({ path, node: raw, key: path.map((segment) => (typeof segment === 'number' ? '*' : segment)).join('.') });
  return out;
}
function setAt(body: Json, path: Array<string | number>, value: Json): Json {
  const copy = JSON.parse(JSON.stringify(body)) as Json; let node = copy as unknown as Record<string | number, Json>;
  for (const key of path.slice(0, -1)) node = node[key] as unknown as Record<string | number, Json>;
  node[path[path.length - 1]] = value; return copy;
}
function removeAt(body: Json, path: Array<string | number>): Json {
  const copy = JSON.parse(JSON.stringify(body)) as Json; let node = copy as unknown as Record<string | number, Json>;
  for (const key of path.slice(0, -1)) node = node[key] as unknown as Record<string | number, Json>;
  delete node[path[path.length - 1]]; return copy;
}
/** Propiedades opcionales (no obligatorias) presentes en el cuerpo: se pueden quitar. */
function optionalPaths(value: Json, raw: Node, path: Array<string | number> = [], out: Array<Array<string | number>> = []): Array<Array<string | number>> {
  const { node } = resolve(raw);
  if (node.type === 'object' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(node.properties ?? {})) if (key in value) { if (!(node.required ?? []).includes(key)) out.push([...path, key]); optionalPaths(value[key], child, [...path, key], out); }
  } else if (node.type === 'array' && Array.isArray(value)) value.forEach((entry, index) => optionalPaths(entry, node.items!, [...path, index], out));
  return out;
}

function responsesOf(): Array<{ operationId: string; operation: string; statuses: Array<[number, string]> }> {
  const doc = parse(readFileSync(join(ROOT, 'mobile-bff-openapi.yaml'), 'utf8')) as { paths: Record<string, Record<string, { operationId: string }>> };
  const ids = new Map<string, string>(); // operación (con :param) → operationId
  for (const [path, methods] of Object.entries(doc.paths)) for (const [method, op] of Object.entries(methods)) ids.set(`${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`, op.operationId);
  return Object.entries(CONTRACT_RESPONSES).map(([operation, byStatus]) => ({ operationId: ids.get(operation)!, operation, statuses: Object.entries(byStatus).map(([status, schema]): [number, string] => [Number(status), schema]).sort((a, b) => a[0] - b[0]) }))
    .sort((a, b) => a.operationId.localeCompare(b.operationId));
}

export function buildCorpus(): CorpusFile[] {
  const examples = new Map<string, { responses: Record<string, Json> }>();
  for (const file of readdirSync(join(ROOT, 'examples')).filter((f) => f.endsWith('.json')).sort()) examples.set(file.replace(/\.json$/, ''), JSON.parse(readFileSync(join(ROOT, 'examples', file), 'utf8')) as { responses: Record<string, Json> });
  const files: CorpusFile[] = [];
  for (const { operationId, operation, statuses } of responsesOf()) {
    const random = prng(SEED ^ [...operationId].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7));
    const cases: CorpusCase[] = [];
    for (const [status, schemaName] of statuses) {
      const root: Node = { $ref: `#/components/schemas/${schemaName}` }; const seen = new Set<string>();
      const add = (name: string, body: Json): void => {
        const text = JSON.stringify(body); if (seen.has(text) || contractValidator.check(operation, status, body) !== null) return; // solo lo que el validador ACEPTA
        seen.add(text); cases.push({ name: `${status}/${name}`, status, body });
      };
      const example = examples.get(operationId)?.responses[String(status)];
      const bases: Array<[string, Json]> = [];
      if (example !== undefined) { bases.push(['ejemplo', example]); add('ejemplo', example); }
      const isError = schemaName === 'ErrorEnvelope'; const many = isError ? 2 : 8; const sweep = !isError || (operationId === 'searchFlights' && [400, 422, 429, 503].includes(status)); // un error es el mismo esquema en todas las operaciones: el barrido completo se hace una vez
      for (let i = 0; i < many; i++) { for (const mode of ['min', 'max'] as const) { const body = sample(root, mode, random); add(`${mode}-${i}`, body); if (i === 0 || (!isError && i === 1 && mode === 'max')) bases.push([`${mode}-${i}`, body]); } }
      // Barrido de valores límite: cada hoja de cada base con cada valor candidato (una clase por hoja y valor) y quitar cada propiedad opcional.
      const swept = new Set<string>();
      for (const [label, base] of sweep ? bases : []) {
        for (const leaf of leaves(base, root)) for (const value of candidates(leaf.node)) { const id = `${leaf.key}=${JSON.stringify(value)}`; if (swept.has(id)) continue; swept.add(id); add(`barrido-${label}-${leaf.key || 'raíz'}=${JSON.stringify(value).slice(0, 24)}`, setAt(base, leaf.path, value)); }
        for (const path of optionalPaths(base, root)) { const id = `sin ${path.map((s) => (typeof s === 'number' ? '*' : s)).join('.')}`; if (swept.has(id)) continue; swept.add(id); add(`barrido-${label}-${id}`, removeAt(base, path)); }
      }
      // Recorrido aleatorio con semilla: varias mutaciones a la vez.
      const walks = isError ? 2 : 40;
      for (let i = 0; i < walks && bases.length > 0; i++) {
        let body = bases[Math.floor(random() * bases.length)][1]; const count = 1 + Math.floor(random() * 4);
        for (let k = 0; k < count; k++) {
          const options = leaves(body, root).filter((leaf) => candidates(leaf.node).length > 0); const optional = optionalPaths(body, root);
          if (optional.length > 0 && random() < 0.25) body = removeAt(body, optional[Math.floor(random() * optional.length)]);
          else if (options.length > 0) { const leaf = options[Math.floor(random() * options.length)]; const values = candidates(leaf.node); body = setAt(body, leaf.path, values[Math.floor(random() * values.length)]); }
        }
        add(`recorrido-${i}`, body);
      }
    }
    files.push({ operationId, operation, cases });
  }
  return files;
}

/** Una línea por caso: los cambios se ven en el diff y el archivo se lee sin cargar un JSON enorme con sangrías. */
export function serialize(file: CorpusFile): string {
  return `{"operationId":${JSON.stringify(file.operationId)},"operation":${JSON.stringify(file.operation)},"cases":[\n${file.cases.map((c) => `  ${JSON.stringify(c)}`).join(',\n')}\n]}\n`;
}
