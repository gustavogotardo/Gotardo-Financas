import { defineConfig, devices } from '@playwright/test';

/**
 * E2E contra a stack de produção em HTTP local (compose.prod.yaml +
 * compose.prod.local.yaml + compose.e2e.yaml, projeto gotardo-e2e): Caddy com
 * o Caddyfile.local na porta 8180, na frente da web e da API. `make e2e` sobe a
 * stack e roda tudo.
 *
 * Em série (workers: 1): todos os testes saem do mesmo IP, e as rotas de auth
 * têm limite por IP (5 cadastros por minuto). Os helpers esperam o Retry-After.
 */
export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8180',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
