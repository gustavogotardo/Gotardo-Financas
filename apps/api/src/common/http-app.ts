import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Configuração HTTP comum ao `main.ts` e aos e2e que precisam do comportamento
 * real (prefixo, validação e IP do cliente).
 *
 * `trust proxy` = 1: a API fica atrás de um único proxy (Caddy), então o IP do
 * cliente é o último valor de `X-Forwarded-For`. Sem isso todo cliente teria o
 * IP do proxy e dividiria o mesmo limite do `ThrottlingModule`; com um valor
 * maior (ou `true`) o cliente poderia forjar o próprio IP.
 */
export function configureHttpApp(app: NestExpressApplication): void {
  app.set('trust proxy', 1);
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
}
