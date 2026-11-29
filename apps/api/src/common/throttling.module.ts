import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

/**
 * Limite de requisições por IP. O limite global é folgado porque o dashboard
 * dispara ~15 chamadas a cada carregamento ou troca de mês; os limites rígidos
 * ficam nas rotas de `auth` (`@Throttle` em `auth.controller.ts`).
 *
 * O `APP_GUARD` daqui é global mesmo vindo de um módulo importado. Sem ele os
 * `@Throttle` não têm efeito. O IP real do cliente depende de `trust proxy`
 * em `main.ts`, já que a API fica atrás do Caddy.
 */
export const GLOBAL_THROTTLE = { ttl: 60_000, limit: 600 };

export const THROTTLE_MESSAGE = 'Muitas tentativas. Aguarde um minuto e tente de novo.';

@Module({
  imports: [
    ThrottlerModule.forRoot({ throttlers: [GLOBAL_THROTTLE], errorMessage: THROTTLE_MESSAGE }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class ThrottlingModule {}
