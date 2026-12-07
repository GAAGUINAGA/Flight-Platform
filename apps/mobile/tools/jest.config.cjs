// Pruebas del generador de tokens XAML y del contenido de la marca. Se ejecutan desde la raíz tras `npm ci`: npx jest -c apps/mobile/tools/jest.config.cjs
// (`*.test.ts`: la raíz solo recoge `*.spec.ts`, así que `npm test` de la raíz no las toca).
module.exports = {
  rootDir: '../../..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/apps/mobile/tools/**/*.test.ts'],
  // `packages/format` importa la tabla de zonas de `@flight-platform/shared/dist/...` (compilada): aquí se lee su fuente, así no hace falta compilar `shared`.
  moduleNameMapper: { '^@flight-platform/shared/dist/src/(.*)$': '<rootDir>/packages/shared/src/$1' },
  transform: { '^.+[.]ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.base.json' }] }
};
