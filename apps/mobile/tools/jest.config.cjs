// Pruebas del generador de tokens XAML. Se ejecutan desde la raíz tras `npm ci`: npx jest -c apps/mobile/tools/jest.config.cjs
// (`*.test.ts`: la raíz solo recoge `*.spec.ts`, así que `npm test` de la raíz no las toca).
module.exports = {
  rootDir: '../../..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/apps/mobile/tools/**/*.test.ts'],
  transform: { '^.+[.]ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.base.json' }] }
};
