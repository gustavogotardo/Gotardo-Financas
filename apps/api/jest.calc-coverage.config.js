// Cobertura das funções de cálculo (revisão #d2): só os testes de unidade, sem
// banco, com mínimo de 90% nesses arquivos. `pnpm --filter @gotardo/api test:calc-coverage`.
const base = require('./jest.config');

module.exports = {
  ...base,
  testPathIgnorePatterns: ['/node_modules/', '/e2e/'],
  collectCoverage: true,
  collectCoverageFrom: [
    'transactions/transaction-math.ts',
    'accounts/invoice-dates.ts',
    'common/calendar-date.ts',
    'common/date-utils.ts',
    'reports/projection.ts',
    'imports/parsers/{csv,ofx,xlsx,types}.ts',
  ],
  coverageReporters: ['text'],
  coverageThreshold: { global: { lines: 90, branches: 90, functions: 90, statements: 90 } },
};
