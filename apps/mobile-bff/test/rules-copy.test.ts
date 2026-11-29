/* global __dirname, __filename */
import { describe, expect, it } from '@jest/globals';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import process from 'node:process';
import { join } from 'node:path';

/**
 * ADR-M0-04 / diseño §3.4: lo que el BFF comparte con la web (reglas de pasajeros, países, tabla de aeropuertos y «hoy en la zona del aeropuerto»)
 * se copia en `src/vendor/` al compilar (nunca se versiona) y debe ser idéntico, byte a byte, al original. La única excepción declarada es
 * `airports.ts`, cuyo import de la tabla de zonas se reescribe a `./airport-zones`. Si falta, si alguien editó la copia o si el original ganó una
 * importación que el BFF no sabe copiar, estas pruebas fallan.
 */
interface Entry { from: string; to: string; transform?: (text: string) => string }
const appRoot = join(__dirname, '..');
const { FILES } = createRequire(__filename)(join(appRoot, 'scripts', 'sync-shared-rules.cjs')) as { FILES: Entry[] };
const expected = (entry: Entry): Buffer => (entry.transform ? Buffer.from(entry.transform(readFileSync(entry.from, 'utf8'))) : readFileSync(entry.from));
const copyOf = (entry: Entry): string => join(appRoot, 'src', 'vendor', entry.to);

describe('copia de lo compartido con la web', () => {
  it('se copian exactamente estos cinco archivos', () => {
    expect(FILES.map((entry) => entry.to).sort()).toEqual(['airport-zones.ts', 'airports.ts', 'countries.ts', 'datetime.ts', 'passenger-rules.ts']);
  });
  it.each(FILES.map((entry) => [entry.to, entry] as const))('src/vendor/%s existe y coincide con su original', (_name, entry) => {
    expect(existsSync(copyOf(entry))).toBe(true);
    expect(readFileSync(copyOf(entry)).equals(expected(entry))).toBe(true);
  });
  it.each(FILES.filter((entry) => !entry.transform && entry.to !== 'datetime.ts').map((entry) => [entry.to, entry] as const))('el original %s no tiene importaciones (si las gana, el BFF no puede copiarlo solo)', (_name, entry) => {
    const text = readFileSync(entry.from, 'utf8');
    expect(/^\s*import\s/m.test(text)).toBe(false);
    expect(/\brequire\(/.test(text)).toBe(false);
  });
  it('las copias con importaciones solo importan entre sí (ningún paquete del monorepo)', () => {
    for (const entry of FILES.filter((item) => item.transform || item.to === 'datetime.ts')) {
      const imports = [...readFileSync(copyOf(entry), 'utf8').matchAll(/from '([^']+)'/g)].map((match) => match[1]);
      expect(imports.every((specifier) => specifier.startsWith('./'))).toBe(true);
    }
  });
  it('src/vendor/ está en .gitignore del BFF y ningún archivo de vendor está versionado', () => {
    expect(readFileSync(join(appRoot, '.gitignore'), 'utf8')).toMatch(/^src\/vendor\/$/m);
    const tracked = execFileSync('git', ['ls-files', '--', 'src/vendor'], { cwd: appRoot, encoding: 'utf8' }).trim();
    expect(tracked).toBe('');
  });
  it('el script de sincronización regenera una copia alterada', () => {
    const entry = FILES.find((item) => item.to === 'airports.ts')!;
    const copy = copyOf(entry);
    const original = readFileSync(copy);
    writeFileSync(copy, `${original.toString('utf8')}\n// alterada`);
    try {
      execFileSync(process.execPath, [join(appRoot, 'scripts', 'sync-shared-rules.cjs')], { stdio: 'ignore' });
      expect(readFileSync(copy).equals(expected(entry))).toBe(true);
    } finally { writeFileSync(copy, expected(entry)); }
  });
});
