/* global __dirname, require */
import process from 'node:process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(__dirname, '../../..');
const MAINS = [
  'platform/api-gateway', 'platform/graphql', 'microservices/esb-service', 'microservices/inventory-service', 'microservices/pricing-service',
  'microservices/ancillaries-service', 'microservices/reservation-service', 'microservices/ticketing-service', 'microservices/operations-service', 'microservices/webhooks-service'
].map((dir) => join(root, dir, 'src/main.ts'));
const START = "import '@flight-platform/shared/dist/src/telemetry/start';";

const withoutComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('TEL-U6 arranque de la telemetría (estática sobre los 10 main.ts)', () => {
  it.each(MAINS)('%s: el arranque es la primera sentencia', (file) => {
    const code = withoutComments(readFileSync(file, 'utf8')).trim();
    expect(code.split(/\r?\n/)[0].trim()).toBe(START);
    // Antes que reflect-metadata, bind-host y cualquier otro import.
    expect(code.indexOf(START)).toBe(0);
  });

  it('hay exactamente 10 procesos', () => { expect(MAINS).toHaveLength(10); });

  it('el punto de entrada solo importa módulos propios sin dependencias pesadas (ni el índice de shared, ni grpc, Nest o Prisma)', () => {
    for (const name of ['start', 'runtime', 'config']) {
      const imports = [...withoutComments(readFileSync(join(root, 'packages/shared/src/telemetry', `${name}.ts`), 'utf8')).matchAll(/(?:from|import)\s+'([^']+)'/g)].map((match) => match[1]);
      for (const specifier of imports) expect(specifier).toMatch(/^(\.\/(runtime|config)|node:process|node:timers)$/);
    }
  });

  it('con TELEMETRY_TARGET sin definir no se carga el SDK ni ningún módulo de OpenTelemetry', () => {
    jest.isolateModules(() => {
      const saved = process.env.TELEMETRY_TARGET; delete process.env.TELEMETRY_TARGET;
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('../src/telemetry/start');
        expect(Object.keys(require.cache).filter((key) => key.includes('@opentelemetry'))).toEqual([]);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        expect((require('../src/telemetry/runtime') as typeof import('../src/telemetry/runtime')).startTelemetry()).toBeUndefined();
      } finally { if (saved !== undefined) process.env.TELEMETRY_TARGET = saved; }
    });
  });

  it('TELEMETRY_TARGET=google aborta el arranque con un mensaje claro', () => {
    jest.isolateModules(() => {
      const saved = process.env.TELEMETRY_TARGET; process.env.TELEMETRY_TARGET = 'google';
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        expect(() => require('../src/telemetry/start')).toThrow(/F12d4/);
      } finally { if (saved === undefined) delete process.env.TELEMETRY_TARGET; else process.env.TELEMETRY_TARGET = saved; }
    });
  });
});
