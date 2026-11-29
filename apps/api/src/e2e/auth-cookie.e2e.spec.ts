import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PrismaModule, PrismaService } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { RefreshTokenCleanupService } from '../auth/refresh-token-cleanup.service';
import { AuthService } from '../auth/auth.service';
import { Logger } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { randomToken, sha256 } from '../common/tokens';

process.env.DATABASE_URL =
  'postgresql://gotardo_test:gotardo_test@localhost:5433/gotardo_test?schema=public';
process.env.JWT_ACCESS_SECRET = 'e2e-jwt-secret';
process.env.JWT_ACCESS_TTL = '15m';
process.env.JWT_REFRESH_TTL = '30d';

type MeResponse = { id: string; familyId: string };

const COOKIE = 'gotardo_refresh';
const DAY = 24 * 3600_000;

// Revisão #11: refresh token em cookie httpOnly, rotação com detecção de reuso
// (com tolerância de 10 s para duas abas renovando juntas) e limpeza diária.
describe('Refresh token em cookie (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let cleanup: RefreshTokenCleanupService;
  const suffix = randomUUID().slice(0, 8);
  const createdFamilies: string[] = [];

  const server = () => app.getHttpServer();

  const setCookies = (res: request.Response): string[] => {
    const header = res.headers['set-cookie'] as unknown;
    return Array.isArray(header) ? (header as string[]) : header ? [String(header)] : [];
  };
  const refreshSetCookie = (res: request.Response) =>
    setCookies(res).find((c) => c.startsWith(`${COOKIE}=`));
  /** `gotardo_refresh=<valor>`, pronto para o cabeçalho Cookie. */
  const cookiePair = (res: request.Response) => refreshSetCookie(res)?.split(';')[0] ?? '';
  const tokenValue = (pair: string) => pair.slice(COOKIE.length + 1);

  const registerAndLogin = async (tag: string) => {
    const email = `${tag}@${suffix}.e2e.gotardo`;
    const reg = await request(server())
      .post('/api/v1/auth/register')
      .send({ name: tag, email, password: 'senha-segura-123', familyName: `Família ${tag}` });
    const me = await request(server())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${(reg.body as { accessToken: string }).accessToken}`);
    const user = me.body as MeResponse;
    createdFamilies.push(user.familyId);
    const login = await request(server())
      .post('/api/v1/auth/login')
      .send({ email, password: 'senha-segura-123' });
    return { reg, login, userId: user.id };
  };

  const refresh = (cookie?: string) => {
    const req = request(server()).post('/api/v1/auth/refresh');
    return cookie ? req.set('Cookie', cookie) : req;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, AuthModule],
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
    cleanup = moduleRef.get(RefreshTokenCleanupService);
  });

  afterAll(async () => {
    await prisma.$transaction([
      prisma.refreshToken.deleteMany({ where: { user: { familyId: { in: createdFamilies } } } }),
      prisma.user.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.family.deleteMany({ where: { id: { in: createdFamilies } } }),
    ]);
    await app.close();
  });

  it('login e registro gravam o cookie com todos os atributos, sem refreshToken no corpo', async () => {
    const { reg, login } = await registerAndLogin('cookie-attrs');
    for (const res of [reg, login]) {
      const cookie = refreshSetCookie(res);
      expect(cookie).toBeDefined();
      const attrs = cookie!.split(';').map((part) => part.trim());
      expect(attrs).toEqual(
        expect.arrayContaining([
          'HttpOnly',
          'Secure',
          'SameSite=Strict',
          'Path=/api/v1/auth',
          `Max-Age=${30 * 24 * 3600}`,
        ]),
      );
      expect(Object.keys(res.body as object).sort()).toEqual(['accessToken', 'expiresIn']);
    }
  });

  it('refresh pelo cookie troca o token; pelo corpo não é mais aceito', async () => {
    const { login } = await registerAndLogin('cookie-rotate');
    const first = cookiePair(login);

    const byBody = await refresh().send({ refreshToken: tokenValue(first) });
    expect(byBody.status).toBe(401);

    const res = await refresh(first);
    expect(res.status).toBe(200);
    const second = cookiePair(res);
    expect(second).not.toBe('');
    expect(second).not.toBe(first);
    expect(Object.keys(res.body as object).sort()).toEqual(['accessToken', 'expiresIn']);
    const me = await request(server())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${(res.body as { accessToken: string }).accessToken}`);
    expect(me.status).toBe(200);
  });

  it('reuso depois de 10 s revoga a cadeia inteira do usuário', async () => {
    const { login, userId } = await registerAndLogin('cookie-reuse');
    const first = cookiePair(login);
    const second = cookiePair(await refresh(first));
    // A troca aconteceu "há 11 s".
    await prisma.refreshToken.update({
      where: { tokenHash: sha256(tokenValue(first)) },
      data: { revokedAt: new Date(Date.now() - 11_000) },
    });

    expect((await refresh(first)).status).toBe(401);
    expect((await refresh(second)).status).toBe(401);
    const active = await prisma.refreshToken.count({ where: { userId, revokedAt: null } });
    expect(active).toBe(0);
  });

  it('reuso dentro de 10 s dá 401 sem revogar nada: a sessão nova continua', async () => {
    const { login } = await registerAndLogin('cookie-race');
    const first = cookiePair(login);
    const second = cookiePair(await refresh(first));

    expect((await refresh(first)).status).toBe(401);
    const res = await refresh(second);
    expect(res.status).toBe(200);
  });

  it('logout revoga o token e apaga o cookie com Max-Age=0', async () => {
    const { login } = await registerAndLogin('cookie-logout');
    const first = cookiePair(login);

    const res = await request(server()).post('/api/v1/auth/logout').set('Cookie', first);
    expect(res.status).toBe(204);
    const cleared = refreshSetCookie(res);
    expect(cleared).toBeDefined();
    const attrs = cleared!.split(';').map((part) => part.trim());
    expect(attrs[0]).toBe(`${COOKIE}=`);
    expect(attrs).toEqual(expect.arrayContaining(['Max-Age=0', 'Path=/api/v1/auth']));

    const stored = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: sha256(tokenValue(first)) },
    });
    expect(stored.revokedAt).not.toBeNull();
    expect((await refresh(first)).status).toBe(401);
  });

  describe('AUTH_COOKIE_INSECURE (ponte da alfa em HTTP)', () => {
    const saved = { nodeEnv: process.env.NODE_ENV, insecure: process.env.AUTH_COOKIE_INSECURE };
    afterEach(() => {
      process.env.NODE_ENV = saved.nodeEnv;
      if (saved.insecure === undefined) delete process.env.AUTH_COOKIE_INSECURE;
      else process.env.AUTH_COOKIE_INSECURE = saved.insecure;
    });

    it('em produção, sem a variável, o cookie sai com Secure', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.AUTH_COOKIE_INSECURE;
      const { login } = await registerAndLogin('cookie-prod-secure');
      const attrs = refreshSetCookie(login)!
        .split(';')
        .map((part) => part.trim());
      expect(attrs).toContain('Secure');
    });

    it('em produção, com a variável, o cookie sai sem Secure e a subida avisa', async () => {
      process.env.NODE_ENV = 'production';
      process.env.AUTH_COOKIE_INSECURE = 'true';
      const { login } = await registerAndLogin('cookie-prod-insecure');
      const attrs = refreshSetCookie(login)!
        .split(';')
        .map((part) => part.trim());
      expect(attrs).not.toContain('Secure');
      expect(attrs).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Strict']));

      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        app.get(AuthService).onModuleInit();
        expect(warn).toHaveBeenCalledWith('cookie de sessão sem Secure: use só na alfa em HTTP');
      } finally {
        warn.mockRestore();
      }
    });
  });

  it('limpeza diária apaga só os vencidos ou revogados há mais de 30 dias', async () => {
    const { userId } = await registerAndLogin('cookie-cleanup');
    const now = new Date('2026-11-29T03:00:00.000Z');
    const make = (data: { expiresAt: Date; revokedAt?: Date }) =>
      prisma.refreshToken.create({ data: { userId, tokenHash: sha256(randomToken(32)), ...data } });
    const expiredLongAgo = await make({ expiresAt: new Date(now.getTime() - 31 * DAY) });
    const revokedLongAgo = await make({
      expiresAt: new Date(now.getTime() + 10 * DAY),
      revokedAt: new Date(now.getTime() - 31 * DAY),
    });
    const revokedRecently = await make({
      expiresAt: new Date(now.getTime() + 10 * DAY),
      revokedAt: new Date(now.getTime() - 5 * DAY),
    });
    const expiredRecently = await make({ expiresAt: new Date(now.getTime() - 5 * DAY) });
    const active = await make({ expiresAt: new Date(now.getTime() + 20 * DAY) });

    const deleted = await cleanup.purge(now);
    expect(deleted).toBeGreaterThanOrEqual(2);
    const remaining = await prisma.refreshToken.findMany({
      where: {
        id: {
          in: [
            expiredLongAgo.id,
            revokedLongAgo.id,
            revokedRecently.id,
            expiredRecently.id,
            active.id,
          ],
        },
      },
      select: { id: true },
    });
    expect(remaining.map((r) => r.id).sort()).toEqual(
      [revokedRecently.id, expiredRecently.id, active.id].sort(),
    );
  });
});
