module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
  },
  collectCoverageFrom: ['**/*.(t|j)s'],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
  // Os e2e rodam contra um Postgres real, com hash argon2 a cada registro/login
  // e parse de PDF, em paralelo: os 5 s padrão do Jest estouram com a máquina
  // carregada (e nos runners do CI). 30 s ainda pega um teste realmente travado.
  testTimeout: 30_000,
  preset: 'ts-jest',
};
