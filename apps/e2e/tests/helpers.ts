import { expect, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';

export const PASSWORD = 'senha-segura-123';
const TOKENS_KEY = 'gotardo.tokens';

/** E-mail único no domínio dos testes (a limpeza local apaga só `@e2e.gotardo`). */
export function uniqueEmail(tag: string): string {
  return `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@e2e.gotardo`;
}

/**
 * POST que respeita o limite por IP das rotas de auth: num 429, espera o
 * Retry-After (ou 60 s) e tenta de novo.
 */
export async function postWithRetry(
  request: APIRequestContext,
  url: string,
  data: unknown,
  headers: Record<string, string> = {},
): Promise<APIResponse> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await request.post(url, { data, headers });
    if (res.status() !== 429) return res;
    const wait = Number(res.headers()['retry-after'] ?? 60);
    await new Promise((resolve) => setTimeout(resolve, (wait + 1) * 1000));
  }
  throw new Error(`${url}: limite de requisições mesmo depois de esperar`);
}

export type Session = { email: string; accessToken: string };

/** Grava o access token no localStorage, como a web faz depois do login. */
export async function storeAccessToken(page: Page, accessToken: string): Promise<void> {
  if (page.url() === 'about:blank') await page.goto('/login');
  await page.evaluate(
    ([key, token]) => localStorage.setItem(key, JSON.stringify({ accessToken: token })),
    [TOKENS_KEY, accessToken] as const,
  );
}

/**
 * Cria uma família nova. O cadastro vai pelo `page.request`, que divide os
 * cookies com o navegador: o cookie de refresh fica no contexto da página,
 * como num cadastro pela tela.
 */
export async function signUp(page: Page, tag: string): Promise<Session> {
  const email = uniqueEmail(tag);
  const res = await postWithRetry(page.request, '/api/v1/auth/register', {
    name: `Teste ${tag}`,
    email,
    password: PASSWORD,
    familyName: `Família ${tag}`,
  });
  expect(res.status(), await res.text()).toBe(201);
  const { accessToken } = (await res.json()) as { accessToken: string };
  await storeAccessToken(page, accessToken);
  return { email, accessToken };
}

/** Chamada autenticada à API, para preparar dados que o teste não exercita pela tela. */
export async function api<T>(
  page: Page,
  session: Session,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  data?: unknown,
): Promise<T> {
  const res = await page.request.fetch(url, {
    method,
    data,
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  expect(res.ok(), `${method} ${url}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/**
 * Clica no botão de envio de um formulário de auth pela tela. Se a API
 * responder 429 (limite por IP, comum quando as suítes rodam em seguida), a
 * tela mostra "Muitas tentativas": espera o minuto do limite e envia de novo.
 */
export async function submitAuthForm(page: Page, button: string, nextUrl: RegExp): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.getByRole('button', { name: button }).click();
    const throttled = page.locator('p.error', { hasText: 'Muitas tentativas' });
    await expect(throttled.or(page.locator('.month-label'))).toBeVisible({ timeout: 20_000 });
    if (!(await throttled.isVisible())) {
      await expect(page).toHaveURL(nextUrl);
      return;
    }
    await page.waitForTimeout(61_000);
  }
  throw new Error(`${button}: limite de requisições mesmo depois de esperar`);
}

/** O dashboard carregou (cabeçalho do mês e seção de contas). */
export async function expectDashboard(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.locator('.month-label')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Contas', exact: true })).toBeVisible();
}

/** Dia de hoje em Brasília (AAAA-MM-DD), o fuso do navegador nos testes. */
export function todayInSaoPaulo(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}
