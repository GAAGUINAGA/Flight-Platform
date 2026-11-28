'use strict';
/* global __dirname, console, process */
/**
 * Copia packages/shared/src/{passenger-rules,countries}.ts a apps/mobile-bff/src/vendor/ (ADR-M0-04).
 * Los dos archivos no tienen importaciones, así el BFF no depende de @flight-platform/shared (gRPC, pino).
 * La copia NO se versiona (src/vendor/ está en .gitignore): se genera en prebuild/pretest/predev, en el Dockerfile y en CI.
 */
const fs = require('node:fs');
const path = require('node:path');

const FILES = ['passenger-rules.ts', 'countries.ts'];
const source = path.resolve(__dirname, '..', '..', '..', 'packages', 'shared', 'src');
const target = path.resolve(__dirname, '..', 'src', 'vendor');

fs.mkdirSync(target, { recursive: true });
for (const file of FILES) {
  const from = path.join(source, file);
  if (!fs.existsSync(from)) { console.error(`sync-shared-rules: falta ${from}`); process.exit(1); }
  fs.copyFileSync(from, path.join(target, file));
}
console.log(`sync-shared-rules: ${FILES.join(', ')} copiados a src/vendor/`);
