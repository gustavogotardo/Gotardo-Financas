'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch, getTokens, setTokens, type AuthTokens, type MeResponse } from './api';
import { clearApiCache } from './pwa-cache';

type RegisterPayload = {
  name: string;
  familyName: string;
  email: string;
  password: string;
};

type AuthState = {
  user: MeResponse | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: RegisterPayload) => Promise<void>;
  acceptInvitation: (token: string, name: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const applyTokens = useCallback((tokens: AuthTokens | null) => {
    setTokens(tokens);
    if (!tokens) setUser(null);
  }, []);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        if (getTokens()) {
          const me = await apiFetch<MeResponse>('/api/v1/auth/me');
          if (active) setUser(me);
        }
      } catch {
        setTokens(null);
      } finally {
        if (active) setLoading(false);
      }
    }
    void bootstrap();
    const onSessionExpired = () => {
      setUser(null);
      // Sessão encerrada sem logout explícito: os dados também saem do aparelho.
      void clearApiCache();
    };
    window.addEventListener('gotardo:session-expired', onSessionExpired);
    return () => {
      active = false;
      window.removeEventListener('gotardo:session-expired', onSessionExpired);
    };
  }, []);

  // Início de sessão (login, registro ou convite). A chave do cache da API no
  // service worker é só a URL: se outro usuário fechou o navegador sem sair, as
  // respostas dele ainda estão lá e apareceriam offline para quem entra agora.
  // Por isso o cache é apagado antes de gravar os tokens novos (e, portanto,
  // antes da primeira resposta da nova sessão).
  const startSession = useCallback(
    async (tokens: AuthTokens) => {
      await clearApiCache();
      applyTokens(tokens);
      const me = await apiFetch<MeResponse>('/api/v1/auth/me');
      setUser(me);
    },
    [applyTokens],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const tokens = await apiFetch<AuthTokens>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      await startSession(tokens);
    },
    [startSession],
  );

  const register = useCallback(
    async (payload: RegisterPayload) => {
      const tokens = await apiFetch<AuthTokens>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await startSession(tokens);
    },
    [startSession],
  );

  const acceptInvitation = useCallback(
    async (token: string, name: string, password: string) => {
      const tokens = await apiFetch<AuthTokens>('/api/v1/auth/accept-invitation', {
        method: 'POST',
        body: JSON.stringify({ token, name, password }),
      });
      await startSession(tokens);
    },
    [startSession],
  );

  const logout = useCallback(async () => {
    const current = getTokens();
    if (current?.refreshToken) {
      try {
        await apiFetch<void>('/api/v1/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken: current.refreshToken }),
        });
      } catch {
        // ignora falha no logout
      }
    }
    applyTokens(null);
    await clearApiCache();
  }, [applyTokens]);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, acceptInvitation, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de <AuthProvider>');
  return ctx;
}
