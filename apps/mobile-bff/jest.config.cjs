// Pruebas del BFF: `*.test.ts` (la raíz solo recoge `*.spec.ts`, así que `npm test` de la raíz no las toca).
module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.test.ts'],
  transform: { '^.+[.]ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }] },
};
