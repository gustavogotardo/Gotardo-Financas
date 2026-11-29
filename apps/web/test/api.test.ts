import { beforeEach, describe, expect, it, vi } from 'vitest';

// lib/api.ts guarda a renovação em andamento no módulo: cada teste importa uma cópia nova.
async function loadApi() {
  vi.resetModules();
  return import('@/lib/api');
}

const TOKENS_KEY = 'gotardo.tokens';
const LOCK_KEY = 'gotardo.refresh-lock';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function storeTokens(accessToken: string) {
  window.localStorage.setItem(TOKENS_KEY, JSON.stringify({ accessToken }));
}

function authHeader(call: unknown[] | undefined): string | undefined {
  const init = call?.[1] as RequestInit | undefined;
  return (init?.headers as Record<string, string> | undefined)?.Authorization;
}

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;

function mockFetch(route: Route) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(route(String(input), init)),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** API de mentira: aceita só o access token `valid`; o refresh devolve `nextToken`. */
function fakeApi(nextToken = 'valid') {
  let valid = 'valid';
  return mockFetch((url, init) => {
    if (url.endsWith('/api/v1/auth/refresh')) {
      valid = nextToken;
      return json({ accessToken: nextToken });
    }
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    return auth === `Bearer ${valid}` ? json({ ok: true }) : json({ message: 'Unauthorized' }, 401);
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('sessão antiga (refresh token no localStorage)', () => {
  it('é descartada na leitura', async () => {
    const api = await loadApi();
    window.localStorage.setItem(
      TOKENS_KEY,
      JSON.stringify({ accessToken: 'a', refreshToken: 'r' }),
    );
    expect(api.getTokens()).toBeNull();
    expect(window.localStorage.getItem(TOKENS_KEY)).toBeNull();
  });

  it('sem accessToken ou com JSON quebrado também não vale', async () => {
    const api = await loadApi();
    window.localStorage.setItem(TOKENS_KEY, JSON.stringify({ expiresIn: 900 }));
    expect(api.getTokens()).toBeNull();
    window.localStorage.setItem(TOKENS_KEY, '{quebrado');
    expect(api.getTokens()).toBeNull();
  });

  it('a sessão nova (só access token) é lida', async () => {
    const api = await loadApi();
    api.setTokens({ accessToken: 'novo', expiresIn: 900 });
    expect(api.getTokens()).toEqual({ accessToken: 'novo', expiresIn: 900 });
  });
});

describe('renovação (401 → refresh → nova tentativa)', () => {
  it('renova pelo cookie e repete a requisição com o token novo', async () => {
    const api = await loadApi();
    storeTokens('vencido');
    const fetchMock = fakeApi('t2');
    await expect(api.apiFetch('/api/v1/accounts')).resolves.toEqual({ ok: true });

    const calls = fetchMock.mock.calls;
    expect(calls.map((c) => String(c[0]))).toEqual([
      '/api/v1/accounts',
      '/api/v1/auth/refresh',
      '/api/v1/accounts',
    ]);
    const refreshInit = calls[1]?.[1];
    expect(refreshInit).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(refreshInit?.body).toBeUndefined();
    expect(authHeader(calls[2])).toBe('Bearer t2');
    expect(api.getTokens()?.accessToken).toBe('t2');
    expect(window.localStorage.getItem(LOCK_KEY)).toBeNull();
  });

  it('pedidos simultâneos na mesma aba fazem um refresh só', async () => {
    const api = await loadApi();
    storeTokens('vencido');
    const fetchMock = fakeApi('t2');
    await Promise.all([
      api.apiFetch('/api/v1/accounts'),
      api.apiFetch('/api/v1/categories'),
      api.apiFetch('/api/v1/envelopes'),
    ]);
    const refreshes = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/refresh'));
    expect(refreshes).toHaveLength(1);
  });

  it('refresh recusado: limpa a sessão e avisa a página', async () => {
    const api = await loadApi();
    storeTokens('vencido');
    mockFetch(() => json({ message: 'Unauthorized' }, 401));
    const expired = vi.fn();
    window.addEventListener('gotardo:session-expired', expired);
    try {
      await expect(api.apiFetch('/api/v1/accounts')).rejects.toMatchObject({ status: 401 });
    } finally {
      window.removeEventListener('gotardo:session-expired', expired);
    }
    expect(expired).toHaveBeenCalledTimes(1);
    expect(api.getTokens()).toBeNull();
  });

  it('refresh recusado porque outra aba já trocou o cookie: usa o token que ela gravou', async () => {
    const api = await loadApi();
    storeTokens('vencido');
    const fetchMock = mockFetch((url, init) => {
      if (url.endsWith('/refresh')) {
        storeTokens('da-outra-aba');
        return json({ message: 'Unauthorized' }, 401);
      }
      return authHeader([url, init]) === 'Bearer da-outra-aba' ? json({ ok: true }) : json({}, 401);
    });
    await expect(api.apiFetch('/api/v1/accounts')).resolves.toEqual({ ok: true });
    expect(authHeader(fetchMock.mock.calls.at(-1))).toBe('Bearer da-outra-aba');
  });

  it('refresh recusado antes de a outra aba gravar o token: espera o token dela, sem derrubar a sessão', async () => {
    // Corrida entre abas: a API troca o cookie para a aba A e dá 401 (janela de
    // tolerância) para a B; a resposta da B chega antes de a A gravar o token.
    const api = await loadApi();
    storeTokens('vencido');
    const fetchMock = mockFetch((url, init) => {
      if (url.endsWith('/refresh')) {
        setTimeout(() => storeTokens('da-aba-a'), 400);
        return json({ message: 'Token inválido' }, 401);
      }
      return authHeader([url, init]) === 'Bearer da-aba-a' ? json({ ok: true }) : json({}, 401);
    });
    const expired = vi.fn();
    window.addEventListener('gotardo:session-expired', expired);
    try {
      await expect(api.apiFetch('/api/v1/accounts')).resolves.toEqual({ ok: true });
    } finally {
      window.removeEventListener('gotardo:session-expired', expired);
    }
    expect(expired).not.toHaveBeenCalled();
    expect(authHeader(fetchMock.mock.calls.at(-1))).toBe('Bearer da-aba-a');
  });

  it('sem sessão, um 401 não tenta renovar', async () => {
    const api = await loadApi();
    const fetchMock = mockFetch(() => json({ message: 'Faça login' }, 401));
    await expect(api.apiFetch('/api/v1/accounts')).rejects.toMatchObject({
      status: 401,
      message: 'Faça login',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('trava entre abas', () => {
  it('outra aba renovando: esta espera o token novo no localStorage, sem chamar o refresh', async () => {
    const api = await loadApi();
    storeTokens('vencido');
    window.localStorage.setItem(LOCK_KEY, JSON.stringify({ takenAt: Date.now() }));
    const fetchMock = mockFetch((url, init) => {
      if (url.endsWith('/refresh')) throw new Error('esta aba não deveria renovar');
      return authHeader([url, init]) === 'Bearer t-outra' ? json({ ok: true }) : json({}, 401);
    });
    setTimeout(() => storeTokens('t-outra'), 300);

    await expect(api.apiFetch('/api/v1/accounts')).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/refresh'))).toBe(false);
  });

  it('trava vencida (aba que caiu no meio): esta assume e renova', async () => {
    const api = await loadApi();
    storeTokens('vencido');
    window.localStorage.setItem(LOCK_KEY, JSON.stringify({ takenAt: Date.now() - 60_000 }));
    const fetchMock = fakeApi('t3');
    await expect(api.apiFetch('/api/v1/accounts')).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/refresh'))).toHaveLength(1);
    expect(window.localStorage.getItem(LOCK_KEY)).toBeNull();
  });

  it('a outra aba não grava token no prazo da trava: sessão expirada', async () => {
    vi.useFakeTimers();
    try {
      const api = await loadApi();
      storeTokens('vencido');
      window.localStorage.setItem(LOCK_KEY, JSON.stringify({ takenAt: Date.now() }));
      mockFetch(() => json({}, 401));
      const result = api.apiFetch('/api/v1/accounts');
      const assertion = expect(result).rejects.toMatchObject({ status: 401 });
      await vi.advanceTimersByTimeAsync(9_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('apiUpload e apiFetchAllPages', () => {
  it('upload também renova e repete', async () => {
    const api = await loadApi();
    storeTokens('vencido');
    fakeApi('t4');
    await expect(api.apiUpload('/api/v1/imports', new FormData())).resolves.toEqual({ ok: true });
  });

  it('segue o X-Next-Cursor até a última página', async () => {
    const api = await loadApi();
    storeTokens('valid');
    const fetchMock = mockFetch((url) => {
      const page = url.includes('cursor=c2') ? 2 : url.includes('cursor=c1') ? 1 : 0;
      const headers: Record<string, string> = page < 2 ? { 'X-Next-Cursor': `c${page + 1}` } : {};
      return new Response(JSON.stringify([page]), { status: 200, headers });
    });
    await expect(api.apiFetchAllPages('/api/v1/transactions?from=2026-11-01')).resolves.toEqual([
      0, 1, 2,
    ]);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      '/api/v1/transactions?from=2026-11-01&cursor=c1',
    );
  });
});
