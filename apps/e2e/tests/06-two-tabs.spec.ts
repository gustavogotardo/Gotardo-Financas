import { expect, test } from '@playwright/test';
import { expectDashboard, signUp } from './helpers';

test('duas abas renovando a sessão ao mesmo tempo continuam logadas', async ({ page, context }) => {
  await signUp(page, 'abas-ui');
  const refreshes: number[] = [];
  context.on('response', (res) => {
    if (new URL(res.url()).pathname === '/api/v1/auth/refresh') refreshes.push(res.status());
  });
  const a = page;
  await a.goto('/dashboard');
  await expectDashboard(a);
  const b = await context.newPage();
  await b.goto('/dashboard');
  await expectDashboard(b);

  for (let round = 1; round <= 2; round += 1) {
    // O access token "vence" nas duas abas (localStorage é dividido): as duas
    // levam 401 juntas e disputam o refresh, como depois de 15 min parado.
    await a.evaluate(() =>
      localStorage.setItem('gotardo.tokens', JSON.stringify({ accessToken: 'vencido' })),
    );
    const before = refreshes.length;
    await Promise.all([
      a.getByRole('button', { name: 'Atualizar' }).click(),
      b.getByRole('button', { name: 'Atualizar' }).click(),
    ]);
    await Promise.all([a.waitForLoadState('networkidle'), b.waitForLoadState('networkidle')]);

    // Uma aba renova. A trava no localStorage não é atômica entre abas: se as
    // duas passarem juntas, a segunda leva 401 na janela de tolerância da API
    // (REUSE_GRACE_MS), nada é revogado e ela usa o token que a outra gravou.
    // Rodadas seguidas do e2e em menos de um minuto esbarram no limite do
    // refresh (10 por minuto por IP): aí aparece 429 aqui.
    await expect
      .poll(() => refreshes.slice(before).includes(200), {
        message: `refresh: ${JSON.stringify(refreshes.slice(before))}`,
      })
      .toBe(true);
    const statuses = refreshes.slice(before);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.every((s) => s === 200 || s === 401)).toBe(true);
    expect(statuses.length).toBeLessThanOrEqual(2);
    await expectDashboard(a);
    await expectDashboard(b);
  }

  // Nenhuma sessão revogada: um novo refresh ainda vale.
  await a.evaluate(() =>
    localStorage.setItem('gotardo.tokens', JSON.stringify({ accessToken: 'vencido' })),
  );
  const before = refreshes.length;
  await a.getByRole('button', { name: 'Atualizar' }).click();
  await expect.poll(() => refreshes.slice(before)).toEqual([200]);
  await expectDashboard(a);

  const me = await b.evaluate(async () => {
    const t = JSON.parse(localStorage.getItem('gotardo.tokens') ?? '{}') as { accessToken: string };
    return (
      await fetch('/api/v1/auth/me', { headers: { Authorization: `Bearer ${t.accessToken}` } })
    ).status;
  });
  expect(me).toBe(200);
});
