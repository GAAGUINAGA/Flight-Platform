import { describe, expect, it } from '@jest/globals';
import { CONTRACT_SCHEMAS } from '../src/infrastructure/contract-schemas';

/**
 * Meta-prueba del esquema (auditoría MOVIL #6, decisión 1): recorre TODOS los esquemas de `contract-schemas.ts` (lo que el BFF usa para validar) y falla si algo queda abierto:
 *  - todo objeto, a cualquier profundidad, cierra `additionalProperties: false`;
 *  - todo texto tiene `format`, `pattern`, `enum` o `maxLength` (ningún texto libre sin tope donde corresponde un tipo);
 *  - todo entero tiene `minimum` y `maximum`; todo arreglo tiene `maxItems`;
 *  - todo nodo declara `type` (o es un `$ref`), y no hay números sin entero ni tipos que el contrato no use.
 * Regresión a probar: quitar un `additionalProperties`, un `pattern` o un `maxLength` del YAML debe hacer fallar esta prueba.
 */
interface Node { type?: string; $ref?: string; properties?: Record<string, Node>; items?: Node; additionalProperties?: unknown; format?: string; pattern?: string; enum?: unknown[]; maxLength?: number; minimum?: number; maximum?: number; maxItems?: number; allOf?: Node[]; anyOf?: Node[]; oneOf?: Node[] }
const schemas = CONTRACT_SCHEMAS.components.schemas as Record<string, Node>;

export function problems(root: Record<string, Node>): string[] {
  const found: string[] = [];
  const walk = (node: Node, path: string): void => {
    if (node.$ref) return; // se revisa en su propio esquema
    if (node.type === undefined && !node.allOf && !node.anyOf && !node.oneOf) found.push(`${path}: sin type`);
    if (node.type === 'object' || node.properties) {
      if (node.additionalProperties !== false) found.push(`${path}: objeto sin additionalProperties:false`);
      for (const [key, child] of Object.entries(node.properties ?? {})) walk(child, `${path}.${key}`);
    }
    if (node.type === 'string' && node.format === undefined && node.pattern === undefined && node.enum === undefined && node.maxLength === undefined) found.push(`${path}: texto sin format, pattern, enum ni maxLength`);
    if (node.type === 'integer' && (node.minimum === undefined || node.maximum === undefined)) found.push(`${path}: entero sin minimum y maximum`);
    if (node.type === 'number') found.push(`${path}: number (usa integer o un string decimal)`);
    if (node.type === 'array') { if (node.maxItems === undefined) found.push(`${path}: arreglo sin maxItems`); if (node.items) walk(node.items, `${path}[]`); else found.push(`${path}: arreglo sin items`); }
    for (const group of [node.allOf, node.anyOf, node.oneOf]) group?.forEach((child, index) => walk(child, `${path}<${index}>`));
  };
  for (const [name, node] of Object.entries(root)) walk(node, name);
  return found;
}

describe('el esquema del contrato móvil está cerrado por construcción', () => {
  it('ningún objeto queda abierto y ningún texto, entero ni arreglo queda sin tope', () => { expect(problems(schemas)).toEqual([]); });
  it('la meta-prueba detecta cada tipo de hueco (un esquema con huecos falla)', () => {
    const holes = problems({
      Open: { type: 'object', properties: { inner: { type: 'object', properties: { a: { type: 'string', maxLength: 5 } } } } },
      Free: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' }, count: { type: 'integer', minimum: 0 }, list: { type: 'array', items: { type: 'string', maxLength: 1 } }, real: { type: 'number' }, nothing: {} } }
    });
    expect(holes).toEqual(expect.arrayContaining(['Open: objeto sin additionalProperties:false', 'Open.inner: objeto sin additionalProperties:false', 'Free.text: texto sin format, pattern, enum ni maxLength', 'Free.count: entero sin minimum y maximum', 'Free.list: arreglo sin maxItems', 'Free.real: number (usa integer o un string decimal)', 'Free.nothing: sin type']));
  });
  it('los patrones de los tipos primitivos son los que .NET puede leer y los que fija el contrato', () => {
    const s = schemas as Record<string, { pattern?: string }>;
    for (const [name, text, ok, no] of [['Amount', '', ['0', '120.50', '999999999999.9999'], ['abc', '-1', '1e3', '1.23456', '12,5', '']], ['Timestamp', '', ['2027-01-10T10:00:00-05:00', '2027-01-10T10:00:00Z', '2027-01-10T10:00:00.1234567+14:00'], ['2027-01-10t10:00:00-05:00', '2027-01-10T10:00:00z', '2027-01-10T10:00:00', '2027-01-10T10:00:00+23:00', '2016-12-31T23:59:60Z', '9999-12-31T23:59:59Z']],
      ['CalendarDate', '', ['2027-01-10', '2099-12-31'], ['2027-1-10', '1999-01-01', '9999-01-01']], ['CurrencyCode', '', ['USD'], ['usd', 'US', 'USDD']]] as Array<[string, string, string[], string[]]>) {
      void text; const re = new RegExp(s[name].pattern!, 'u');
      for (const value of ok) expect({ name, value, accepted: re.test(value) }).toEqual({ name, value, accepted: true });
      for (const value of no) expect({ name, value, accepted: re.test(value) }).toEqual({ name, value, accepted: false });
    }
  });
});
