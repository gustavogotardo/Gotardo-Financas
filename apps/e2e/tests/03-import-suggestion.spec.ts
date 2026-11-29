import { expect, test } from '@playwright/test';
import { api, expectDashboard, signUp, todayInSaoPaulo } from './helpers';

type Transaction = {
  id: string;
  description: string;
  categoryId: string | null;
  suggestedCategoryId: string | null;
};

test('importar um extrato CSV e aplicar a sugestão de categoria', async ({ page }) => {
  const session = await signUp(page, 'import-ui');
  const category = await api<{ id: string }>(page, session, 'POST', '/api/v1/categories', {
    name: 'Alimentação',
  });
  await api(page, session, 'POST', '/api/v1/accounts', { name: 'Conta extrato', type: 'CHECKING' });

  await page.goto('/dashboard');
  await expectDashboard(page);
  await page.getByRole('button', { name: '+ Importar extrato' }).click();
  await page.getByLabel('Conta de destino').selectOption({ label: 'Conta extrato' });
  const [day, month, year] = todayInSaoPaulo().split('-').reverse();
  await page.getByLabel(/^Arquivo/).setInputFiles({
    name: 'extrato.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      `Data,Descrição,Valor\n${day}/${month}/${year},Supermercado Bom Preço,-42.50\n`,
    ),
  });
  await page.getByRole('button', { name: 'Importar', exact: true }).click();

  // O import-worker lê o arquivo e o ML sugere a categoria.
  let imported: Transaction | undefined;
  await expect
    .poll(
      async () => {
        const list = await api<Transaction[]>(page, session, 'GET', '/api/v1/transactions');
        imported = list.find((t) => /supermercado bom preço/i.test(t.description));
        return imported?.suggestedCategoryId ?? null;
      },
      { timeout: 60_000 },
    )
    .toBe(category.id);
  expect(imported?.categoryId).toBeNull();

  await page.getByRole('button', { name: 'Atualizar' }).click();
  const block = page.locator('.method-block', { hasText: /supermercado bom preço/i });
  await block.getByRole('button', { name: 'Editar' }).click();
  await block.getByLabel('Selecionar todas').check();
  await block.getByRole('button', { name: 'Aplicar sugestões' }).click();

  await expect
    .poll(async () => {
      const list = await api<Transaction[]>(page, session, 'GET', '/api/v1/transactions');
      return list.find((t) => t.id === imported?.id)?.categoryId ?? null;
    })
    .toBe(category.id);
});
