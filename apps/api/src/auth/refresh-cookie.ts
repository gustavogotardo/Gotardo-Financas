import type { CookieOptions } from 'express';
import type { ConfigService } from '@nestjs/config';

/**
 * Refresh token em cookie: httpOnly (fora do alcance do JavaScript),
 * SameSite=Strict (outro site não consegue fazer o navegador mandá-lo) e Path
 * restrito às rotas de auth. Só funciona com a web e a API na mesma origem
 * (Caddy em produção, rewrite do Next em dev).
 */
export const REFRESH_COOKIE = 'gotardo_refresh';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export const INSECURE_COOKIE_WARNING = 'cookie de sessão sem Secure: use só na alfa em HTTP';

/**
 * `Secure` por padrão. `AUTH_COOKIE_INSECURE=true` o desliga, inclusive em
 * produção: é a ponte da alfa em HTTP puro, onde o navegador descartaria um
 * cookie Secure. Em produção, só o compose.prod.local.yaml repassa a variável à
 * API; ela sai quando a alfa tiver HTTPS.
 */
export function isInsecureCookie(config: ConfigService): boolean {
  return config.get<string>('AUTH_COOKIE_INSECURE') === 'true';
}

function isSecure(config: ConfigService): boolean {
  return !isInsecureCookie(config);
}

export function refreshCookieOptions(config: ConfigService, maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    secure: isSecure(config),
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: maxAgeMs,
  };
}

/** Valor de um cookie no cabeçalho `Cookie` (sem depender do cookie-parser). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
