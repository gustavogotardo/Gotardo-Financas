import { expect, test } from '@playwright/test';
import { PASSWORD, api, expectDashboard, signUp, storeAccessToken, uniqueEmail } from './helpers';

test('convidar um membro pela tela; o MEMBER lê mas não escreve', async ({ page, browser }) => {
  const owner = await signUp(page, 'dono-ui');
  await api(page, owner, 'POST', '/api/v1/accounts', {
    name: 'Conta da família',
    type: 'CHECKING',
  });

  await page.goto('/familia');
  const memberEmail = uniqueEmail('membro-ui');
  await page.getByLabel('Email', { exact: true }).fill(memberEmail);
  await page.getByLabel('Papel').selectOption('MEMBER');
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/family/invitations') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Convidar' }).click();
  const { inviteToken } = (await (await created).json()) as { inviteToken: string };
  await expect(page.getByRole('cell', { name: memberEmail })).toBeVisible();

  // O membro aceita num navegador separado.
  const memberContext = await browser.newContext();
  const member = await memberContext.newPage();
  try {
    await member.goto(`/register?invite=${encodeURIComponent(inviteToken)}`);
    await expect(member.getByRole('heading', { name: 'Aceitar convite' })).toBeVisible();
    await member.getByLabel('Seu nome').fill('Membro E2E');
    const emailField = member.getByLabel('E-mail');
    if (await emailField.isVisible()) await emailField.fill(memberEmail);
    await member.getByLabel('Senha').fill(PASSWORD);
    await member.getByRole('button', { name: 'Aceitar convite' }).click();
    await expectDashboard(member);

    // Lê os dados da família, sem os botões de escrita.
    await expect(member.getByRole('cell', { name: 'Conta da família' })).toBeVisible();
    await expect(member.getByRole('button', { name: '+ Nova conta' })).toHaveCount(0);
    await expect(member.getByRole('button', { name: 'Nova transação' })).toHaveCount(0);

    // E a API recusa a escrita.
    const token = await member.evaluate(
      () =>
        (JSON.parse(localStorage.getItem('gotardo.tokens') ?? '{}') as { accessToken: string })
          .accessToken,
    );
    const write = await member.request.post('/api/v1/accounts', {
      data: { name: 'Não pode', type: 'CASH' },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(write.status()).toBe(403);
    await storeAccessToken(member, token);
  } finally {
    await memberContext.close();
  }
});
