import { expect, test } from '@playwright/test';
import { expectDashboard, signUp } from './helpers';

test('depois de uma visita, o painel abre offline pelo service worker', async ({
  page,
  context,
}) => {
  await signUp(page, 'offline-ui');
  await page.goto('/dashboard');
  await expectDashboard(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // A primeira visita registra o SW; a segunda já passa por ele e enche os caches.
  await page.reload();
  await expectDashboard(page);
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  try {
    await page.reload();
    await expectDashboard(page);
    await page.goto('/pagina-que-nunca-foi-visitada');
    await expect(page.getByRole('heading', { name: 'Você está offline' })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
