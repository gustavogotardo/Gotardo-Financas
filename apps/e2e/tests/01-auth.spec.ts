import { expect, test } from '@playwright/test';
import { PASSWORD, expectDashboard, submitAuthForm, uniqueEmail } from './helpers';

test('registrar pela tela, sair e entrar de novo', async ({ page, context }) => {
  const email = uniqueEmail('auth-ui');
  await page.goto('/register');
  await page.getByLabel('Seu nome').fill('Pessoa E2E');
  await page.getByLabel('Nome da família').fill('Família E2E');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(PASSWORD);
  await submitAuthForm(page, 'Criar conta', /\/dashboard/);
  await expectDashboard(page);

  // A sessão: access token no localStorage, refresh só no cookie HttpOnly.
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('gotardo.tokens') ?? '{}'),
  );
  expect(Object.keys(stored)).not.toContain('refreshToken');
  const cookie = (await context.cookies()).find((c) => c.name === 'gotardo_refresh');
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/v1/auth' });
  expect(await page.evaluate(() => document.cookie)).not.toContain('gotardo_refresh');

  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(PASSWORD);
  await submitAuthForm(page, 'Entrar', /\/dashboard/);
  await expectDashboard(page);
});

test('senha errada mostra o erro e não entra', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(uniqueEmail('nao-existe'));
  await page.getByLabel('Senha').fill('senha-errada-123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('p.error')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test('sessão do formato antigo (refresh no localStorage) volta para o login', async ({ page }) => {
  await page.goto('/login');
  await page.evaluate(() =>
    localStorage.setItem(
      'gotardo.tokens',
      JSON.stringify({ accessToken: 'antigo', refreshToken: 'antigo-refresh' }),
    ),
  );
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login/);
  expect(await page.evaluate(() => localStorage.getItem('gotardo.tokens'))).toBeNull();
});
