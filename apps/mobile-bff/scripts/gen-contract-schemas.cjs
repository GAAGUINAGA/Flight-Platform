/* global __dirname, process */
/* Genera src/infrastructure/contract-schemas.ts desde contracts/mobile/mobile-bff-openapi.yaml (auditoría MOVIL #5, validación de salida).
 * El BFF no lee el YAML en producción (la imagen no lo lleva): valida con este módulo, y una prueba exige que coincida con el YAML.
 *   node scripts/gen-contract-schemas.cjs          escribe el archivo
 * `yaml` es dependencia de desarrollo: solo se usa aquí y en las pruebas. */
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { parse } = require('yaml');

const YAML_PATH = join(__dirname, '..', '..', '..', 'contracts', 'mobile', 'mobile-bff-openapi.yaml');
const OUT_PATH = join(__dirname, '..', 'src', 'infrastructure', 'contract-schemas.ts');

function generate(yamlText) {
  const doc = parse(yamlText);
  const responses = {};
  for (const [path, methods] of Object.entries(doc.paths)) for (const [method, op] of Object.entries(methods)) {
    const key = `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`; // misma forma que `res.locals.operation`
    responses[key] = {};
    for (const [status, declared] of Object.entries(op.responses)) {
      const content = declared.$ref ? doc.components.responses[declared.$ref.split('/').pop()].content : declared.content;
      if (content) responses[key][status] = content['application/json'].schema.$ref.split('/').pop();
    }
  }
  return `// GENERADO por scripts/gen-contract-schemas.cjs desde contracts/mobile/mobile-bff-openapi.yaml. No editar a mano: una prueba exige que coincida con el contrato.\n`
    + `export const CONTRACT_SCHEMAS: { components: { schemas: Record<string, unknown> } } = ${JSON.stringify({ components: { schemas: doc.components.schemas } }, null, 1)};\n`
    + `/** Operación (como \`res.locals.operation\`) → estado → nombre del esquema de la respuesta. */\n`
    + `export const CONTRACT_RESPONSES: Record<string, Record<string, string>> = ${JSON.stringify(responses, null, 1)};\n`;
}
module.exports = { generate, YAML_PATH, OUT_PATH };
if (require.main === module) { writeFileSync(OUT_PATH, generate(readFileSync(YAML_PATH, 'utf8'))); process.stdout.write(`escrito ${OUT_PATH}\n`); }
