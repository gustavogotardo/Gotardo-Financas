import { expect, test } from '@playwright/test';
import { expectDashboard, signUp } from './helpers';

test('nenhuma violação de CSP nem erro de console nas telas, atrás do Caddy', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });

  const first = await page.goto('/login');
  const headers = first?.headers() ?? {};
  expect(headers['content-security-policy']).toContain("default-src 'self'");
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['server']).toBeUndefined();
  // HTTP local (Caddyfile.local): sem HSTS.
  expect(headers['strict-transport-security']).toBeUndefined();

  await signUp(page, 'csp-ui');
  await page.goto('/dashboard');
  await expectDashboard(page);
  await page.waitForLoadState('networkidle');
  for (const path of ['/metas', '/familia', '/offline', '/dashboard']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
  }
  expect(problems).toEqual([]);
});
