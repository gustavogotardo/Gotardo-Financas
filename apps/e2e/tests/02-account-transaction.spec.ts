import { expect, test } from '@playwright/test';
import { api, expectDashboard, signUp } from './helpers';

type Account = { id: string; name: string; balance: string };

test('criar conta e transação pela tela, confirmar e conferir o saldo', async ({ page }) => {
  const session = await signUp(page, 'conta-ui');
  await page.goto('/dashboard');
  await expectDashboard(page);

  await page.getByRole('button', { name: '+ Nova conta' }).click();
  await page.getByLabel('Nome', { exact: true }).fill('Conta E2E');
  await page.getByLabel(/^Saldo inicial/).fill('1000');
  await page.getByRole('button', { name: /salvar|criar/i }).click();
  const accountsTable = page.locator('section', {
    has: page.getByRole('heading', { name: 'Contas', exact: true }),
  });
  await expect(accountsTable.getByRole('row', { name: /Conta E2E/ })).toContainText('1.000,00');

  await page.getByRole('button', { name: 'Nova transação' }).click();
  await page.getByLabel(/^Descrição/).fill('Supermercado E2E');
  await page.getByLabel(/^Valor/).fill('250.40');
  await page.getByLabel('Status').selectOption('PENDING');
  await page.getByRole('button', { name: /salvar|criar|lançar/i }).click();

  // Pendente não mexe no saldo.
  await expect(page.getByText(/supermercado e2e/i).first()).toBeVisible();
  await expect(accountsTable.getByRole('row', { name: /Conta E2E/ })).toContainText('1.000,00');

  // "Confirmar todas" pergunta antes (window.confirm); o Playwright recusa diálogos por padrão.
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Confirmar todas (1)' }).click();
  await expect(accountsTable.getByRole('row', { name: /Conta E2E/ })).toContainText('749,60');

  const accounts = await api<Account[]>(page, session, 'GET', '/api/v1/accounts');
  expect(accounts.find((a) => a.name === 'Conta E2E')?.balance).toBe('749.6');
});
