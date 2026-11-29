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

/**
 * `Secure` sempre em produção. Fora dela, `AUTH_COOKIE_INSECURE=true` permite
 * desligá-lo (HTTP sem localhost em dev).
 */
function isSecure(config: ConfigService): boolean {
  const production = config.get<string>('NODE_ENV') === 'production';
  return production || config.get<string>('AUTH_COOKIE_INSECURE') !== 'true';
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
