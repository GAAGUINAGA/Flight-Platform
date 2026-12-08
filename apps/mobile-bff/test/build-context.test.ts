/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// `scripts/build-context.ps1` arma la carpeta mínima que se sube a Cloud Build. Su lista de orígenes debe ser exactamente la de las líneas COPY del Dockerfile
// (sin `--from=`, que copia entre etapas): si el Dockerfile gana o pierde un COPY y el script no, esta prueba falla.
const appRoot = join(__dirname, '..');
const dockerfile = readFileSync(join(appRoot, 'Dockerfile'), 'utf8');
const script = readFileSync(join(appRoot, 'scripts', 'build-context.ps1'), 'utf8');

const copySources = (): string[] => dockerfile.split(/\r?\n/)
  .filter((line) => /^COPY\s/.test(line) && !line.includes('--from='))
  .flatMap((line) => line.replace(/^COPY\s+/, '').trim().split(/\s+/).slice(0, -1)) // el último token es el destino
  .map((source) => source.replace(/^\.\//, '').replace(/\/$/, ''));

const scriptSources = (): string[] => {
  const block = /# BEGIN SOURCES[^\n]*\n([\s\S]*?)# END SOURCES/.exec(script)?.[1] ?? '';
  return [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
};

describe('contexto mínimo de compilación (build-context.ps1)', () => {
  it('la lista del script coincide con las líneas COPY del Dockerfile', () => {
    expect(copySources().length).toBeGreaterThan(5);
    expect([...scriptSources()].sort()).toEqual([...copySources()].sort());
  });
  it('el Dockerfile viaja en el contexto, falla si falta algo y no incluye lo generado', () => {
    expect(script).toContain("$Dockerfile = 'apps/mobile-bff/Dockerfile'");
    expect(script).toContain('Faltan archivos que el Dockerfile necesita');
    for (const generated of ['vendor', 'node_modules', 'dist']) expect(script).toContain(`'${generated}'`);
  });
});
