'use strict';
/* global __dirname, console, process */
/**
 * Copia a apps/mobile-bff/src/vendor/ lo que el BFF comparte con la web (ADR-M0-04):
 *   - packages/shared/src/{passenger-rules,countries,airport-zones}.ts  (sin importaciones: copia idéntica)
 *   - packages/format/src/{airports,datetime}.ts                        (la tabla de aeropuertos y «hoy en la zona del aeropuerto» de la web;
 *     `airports.ts` importa la tabla de zonas por la subruta `@flight-platform/shared/dist/...`: la copia solo reescribe ESE import a `./airport-zones`)
 * Así el BFF no depende de @flight-platform/shared (gRPC, pino) ni de @flight-platform/format (qrcode).
 * La copia NO se versiona (src/vendor/ está en .gitignore): se genera en prebuild/pretest/predev, en el Dockerfile y en CI.
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..', '..', 'packages');
const AIRPORT_IMPORT = "from '@flight-platform/shared/dist/src/airport-zones'";
/** Cada entrada: origen, nombre en vendor y (opcional) la transformación exacta que se le aplica. Las pruebas usan la misma tabla. */
const FILES = [
  { from: path.join(root, 'shared', 'src', 'passenger-rules.ts'), to: 'passenger-rules.ts' },
  { from: path.join(root, 'shared', 'src', 'countries.ts'), to: 'countries.ts' },
  { from: path.join(root, 'shared', 'src', 'airport-zones.ts'), to: 'airport-zones.ts' },
  { from: path.join(root, 'format', 'src', 'airports.ts'), to: 'airports.ts', transform: (text) => {
    if (!text.includes(AIRPORT_IMPORT)) throw new Error(`packages/format/src/airports.ts ya no importa ${AIRPORT_IMPORT}: revisa sync-shared-rules.cjs`);
    return text.replace(AIRPORT_IMPORT, "from './airport-zones'");
  } },
  { from: path.join(root, 'format', 'src', 'datetime.ts'), to: 'datetime.ts' }
];
module.exports = { FILES };

if (require.main === module) {
  const target = path.resolve(__dirname, '..', 'src', 'vendor');
  fs.mkdirSync(target, { recursive: true });
  for (const file of FILES) {
    if (!fs.existsSync(file.from)) { console.error(`sync-shared-rules: falta ${file.from}`); process.exit(1); }
    const bytes = fs.readFileSync(file.from);
    fs.writeFileSync(path.join(target, file.to), file.transform ? file.transform(bytes.toString('utf8')) : bytes);
  }
  console.log(`sync-shared-rules: ${FILES.map((file) => file.to).join(', ')} copiados a src/vendor/`);
}
