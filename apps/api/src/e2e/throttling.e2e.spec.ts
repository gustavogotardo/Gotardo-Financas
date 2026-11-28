import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PrismaModule, PrismaService } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { ThrottlingModule } from '../common/throttling.module';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';

process.env.DATABASE_URL =
  'postgresql://gotardo_test:gotardo_test@localhost:5433/gotardo_test?schema=public';
process.env.JWT_ACCESS_SECRET = 'e2e-jwt-secret';
process.env.JWT_ACCESS_TTL = '15m';
process.env.JWT_REFRESH_TTL = '30d';

// Único spec que monta o ThrottlingModule real (o mesmo do AppModule). Os demais
// e2e não o importam, então não sofrem com os limites de login por minuto.
describe('Limite de tentativas (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const suffix = randomUUID().slice(0, 8);
  const email = `throttle@${suffix}.e2e.gotardo`;
  const password = 'senha-segura-123';
  let familyId: string | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        ThrottlingModule,
        AuthModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    prisma = moduleRef.get(PrismaService);

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Throttle', email, password, familyName: `Família ${suffix}` });
    expect(reg.status).toBe(201);
    const user = await prisma.user.findUnique({ where: { email } });
    familyId = user?.familyId;
  });

  afterAll(async () => {
    if (familyId) {
      await prisma.category.deleteMany({ where: { familyId } });
      await prisma.refreshToken.deleteMany({ where: { user: { familyId } } });
      await prisma.user.deleteMany({ where: { familyId } });
      await prisma.family.deleteMany({ where: { id: familyId } });
    }
    await app.close();
  });

  it('o 11º POST /auth/login no mesmo minuto recebe 429', async () => {
    const login = () =>
      request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password });

    for (let i = 1; i <= 10; i++) {
      const res = await login();
      expect(res.status).toBe(200);
    }

    const blocked = await login();
    expect(blocked.status).toBe(429);
    expect((blocked.body as { message?: string }).message).toBe(
      'Muitas tentativas. Aguarde um minuto e tente de novo.',
    );
  });
});
