/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { join } from 'node:path';

/**
 * ADR-M0-04 / diseño §3.4: la copia de las reglas en `src/vendor/` se GENERA al compilar (nunca se versiona) y debe ser idéntica,
 * byte a byte, al original de `packages/shared`. Si falta, si alguien la editó o si el original ganó una importación, estas pruebas fallan.
 */
const appRoot = join(__dirname, '..');
const sharedSrc = join(appRoot, '..', '..', 'packages', 'shared', 'src');
const FILES = ['passenger-rules.ts', 'countries.ts'];

describe('copia de las reglas compartidas', () => {
  it.each(FILES)('src/vendor/%s existe y es idéntica a packages/shared/src/%s', (file) => {
    const copy = join(appRoot, 'src', 'vendor', file);
    expect(existsSync(copy)).toBe(true);
    expect(readFileSync(copy).equals(readFileSync(join(sharedSrc, file)))).toBe(true);
  });
  it.each(FILES)('el original %s no tiene importaciones (si las gana, el BFF no puede copiarlo solo)', (file) => {
    const text = readFileSync(join(sharedSrc, file), 'utf8');
    expect(/^\s*import\s/m.test(text)).toBe(false);
    expect(/\brequire\(/.test(text)).toBe(false);
  });
  it('src/vendor/ está en .gitignore del BFF y ningún archivo de vendor está versionado', () => {
    expect(readFileSync(join(appRoot, '.gitignore'), 'utf8')).toMatch(/^src\/vendor\/$/m);
    const tracked = execFileSync('git', ['ls-files', '--', 'src/vendor'], { cwd: appRoot, encoding: 'utf8' }).trim();
    expect(tracked).toBe('');
  });
  it('el script de sincronización regenera una copia alterada', () => {
    const copy = join(appRoot, 'src', 'vendor', 'passenger-rules.ts');
    const original = readFileSync(copy);
    writeFileSync(copy, `${original.toString('utf8')}\n// alterada`);
    try {
      execFileSync(process.execPath, [join(appRoot, 'scripts', 'sync-shared-rules.cjs')], { stdio: 'ignore' });
      expect(readFileSync(copy).equals(readFileSync(join(sharedSrc, 'passenger-rules.ts')))).toBe(true);
    } finally { writeFileSync(copy, readFileSync(join(sharedSrc, 'passenger-rules.ts'))); }
  });
});
