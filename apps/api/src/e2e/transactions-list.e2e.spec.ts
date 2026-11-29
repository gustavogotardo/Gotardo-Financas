import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PrismaModule, PrismaService } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { AccountsModule } from '../accounts/accounts.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { expectBalancesConsistent } from './helpers/balance-invariant';

process.env.DATABASE_URL =
  'postgresql://gotardo_test:gotardo_test@localhost:5433/gotardo_test?schema=public';
process.env.JWT_ACCESS_SECRET = 'e2e-jwt-secret';
process.env.JWT_ACCESS_TTL = '15m';
process.env.JWT_REFRESH_TTL = '30d';

type TokensResponse = { accessToken: string };
type MeResponse = { id: string; familyId: string };
type TransactionResponse = { id: string; description: string; date: string; memberId: string };

const NEXT_CURSOR = 'x-next-cursor';

// Revisão #9: GET /transactions com período (from/to), paginação por cursor
// (limit + cabeçalho X-Next-Cursor) e limite padrão de 200, sem nunca devolver
// a família inteira.
describe('GET /transactions: período e paginação (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const suffix = randomUUID().slice(0, 8);
  const createdFamilies: string[] = [];

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const setupFamily = async (tag: string) => {
    const reg = await request(server())
      .post('/api/v1/auth/register')
      .send({
        name: tag,
        email: `${tag}@${suffix}.e2e.gotardo`,
        password: 'senha-segura-123',
        familyName: `Família ${tag} ${suffix}`,
      });
    const { accessToken: token } = reg.body as TokensResponse;
    const meRes = await request(server()).get('/api/v1/auth/me').set(auth(token));
    const { familyId, id: userId } = meRes.body as MeResponse;
    createdFamilies.push(familyId);
    const account = await request(server())
      .post('/api/v1/accounts')
      .set(auth(token))
      .send({ name: 'Conta', type: 'CHECKING' });
    return { token, familyId, userId, accountId: (account.body as { id: string }).id };
  };

  /** Insere direto no banco (rápido e com datas exatas); só a leitura passa pela API. */
  const seed = (
    family: { familyId: string; accountId: string },
    rows: Array<{ description: string; date: string; memberId?: string }>,
  ) =>
    prisma.transaction.createMany({
      data: rows.map((row) => ({
        familyId: family.familyId,
        accountId: family.accountId,
        description: row.description,
        date: new Date(row.date),
        amount: 10,
        memberId: row.memberId ?? null,
      })),
    });

  const list = (token: string, query: Record<string, string | number> = {}) =>
    request(server()).get('/api/v1/transactions').query(query).set(auth(token));

  const descriptions = (body: unknown) =>
    (body as TransactionResponse[]).map((tx) => tx.description);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        AuthModule,
        AccountsModule,
        TransactionsModule,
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
  });

  afterAll(async () => {
    await expectBalancesConsistent(prisma, createdFamilies);
    await prisma.$transaction([
      prisma.transaction.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.account.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.notification.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.refreshToken.deleteMany({ where: { user: { familyId: { in: createdFamilies } } } }),
      prisma.user.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.family.deleteMany({ where: { id: { in: createdFamilies } } }),
    ]);
    await app.close();
  });

  it('from e to filtram o período, com os dois limites inclusivos, da mais recente para a mais antiga', async () => {
    const family = await setupFamily('period');
    await seed(family, [
      { description: 'outubro', date: '2026-10-31T12:00:00.000Z' },
      { description: 'início', date: '2026-11-01T12:00:00.000Z' },
      { description: 'meio', date: '2026-11-15T12:00:00.000Z' },
      { description: 'fim', date: '2026-11-30T12:00:00.000Z' },
      { description: 'dezembro', date: '2026-12-01T12:00:00.000Z' },
    ]);

    // Dias inteiros (revisão #h): from e to são AAAA-MM-DD, os dois inclusivos.
    const res = await list(family.token, { from: '2026-11-01', to: '2026-11-30' });
    expect(res.status).toBe(200);
    expect(descriptions(res.body)).toEqual(['fim', 'meio', 'início']);
    expect(res.headers[NEXT_CURSOR]).toBeUndefined();

    const onlyFrom = await list(family.token, { from: '2026-11-30' });
    expect(descriptions(onlyFrom.body)).toEqual(['dezembro', 'fim']);
    const onlyTo = await list(family.token, { to: '2026-11-01' });
    expect(descriptions(onlyTo.body)).toEqual(['início', 'outubro']);
  });

  it('pagina por cursor sem repetir nem pular linhas, inclusive com datas iguais', async () => {
    const family = await setupFamily('cursor');
    await seed(family, [
      { description: 'a', date: '2026-11-05T12:00:00.000Z' },
      { description: 'b', date: '2026-11-04T12:00:00.000Z' },
      { description: 'c', date: '2026-11-04T12:00:00.000Z' },
      { description: 'd', date: '2026-11-04T12:00:00.000Z' },
      { description: 'e', date: '2026-11-01T12:00:00.000Z' },
    ]);
    const all = await list(family.token);
    const expectedOrder = descriptions(all.body);
    expect(expectedOrder).toHaveLength(5);

    const pages: string[][] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i += 1) {
      const res = await list(family.token, { limit: 2, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      pages.push(descriptions(res.body));
      cursor = res.headers[NEXT_CURSOR] as string | undefined;
      if (!cursor) break;
    }
    expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
    expect(pages.flat()).toEqual(expectedOrder);
    expect(pages.flat()[0]).toBe('a');
    expect(pages.flat()[4]).toBe('e');
  });

  it('sem from/to devolve as 200 mais recentes e um cursor para o resto', async () => {
    const family = await setupFamily('default-limit');
    await seed(
      family,
      Array.from({ length: 201 }, (_, i) => ({
        description: `t${String(i).padStart(3, '0')}`,
        date: new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString(),
      })),
    );

    const first = await list(family.token);
    expect(first.status).toBe(200);
    expect(first.body as unknown[]).toHaveLength(200);
    expect(descriptions(first.body)[0]).toBe('t200');
    const cursor = first.headers[NEXT_CURSOR] as string;
    expect(cursor).toBeTruthy();

    const second = await list(family.token, { cursor });
    expect(descriptions(second.body)).toEqual(['t000']);
    expect(second.headers[NEXT_CURSOR]).toBeUndefined();
  });

  it.each([
    ['limit=0', { limit: 0 }],
    ['limit acima do máximo', { limit: 501 }],
    ['limit não numérico', { limit: 'abc' }],
    ['cursor inválido', { cursor: 'lixo' }],
    ['from inválido', { from: 'ontem' }],
    ['parâmetro desconhecido', { page: 2 }],
  ])('400 para %s', async (_label, query) => {
    const family = await setupFamily(`invalid-${Object.keys(query)[0]}-${Object.values(query)[0]}`);
    const res = await list(family.token, query as Record<string, string | number>);
    expect(res.status).toBe(400);
  });

  it('isolamento: nunca devolve transações de outra família, nem com o cursor dela', async () => {
    const a = await setupFamily('iso-a');
    const b = await setupFamily('iso-b');
    await seed(a, [
      { description: 'A1', date: '2026-11-10T12:00:00.000Z' },
      { description: 'A2', date: '2026-11-08T12:00:00.000Z' },
    ]);
    await seed(b, [
      { description: 'B1', date: '2026-11-12T12:00:00.000Z' },
      { description: 'B2', date: '2026-11-09T12:00:00.000Z' },
      { description: 'B3', date: '2026-11-07T12:00:00.000Z' },
    ]);

    const period = { from: '2026-11-01', to: '2026-11-30' };
    expect(descriptions((await list(a.token, period)).body)).toEqual(['A1', 'A2']);

    const bFirstPage = await list(b.token, { limit: 1 });
    expect(descriptions(bFirstPage.body)).toEqual(['B1']);
    const bCursor = bFirstPage.headers[NEXT_CURSOR] as string;
    expect(bCursor).toBeTruthy();
    // O cursor só diz "depois de (data, id)": usado por A, devolve linhas de A.
    const aWithBCursor = await list(a.token, { cursor: bCursor });
    expect(descriptions(aWithBCursor.body)).toEqual(['A1', 'A2']);
  });

  it('o filtro memberId continua valendo junto com o período e a paginação', async () => {
    const family = await setupFamily('member');
    await seed(family, [
      { description: 'pessoal-1', date: '2026-11-20T12:00:00.000Z', memberId: family.userId },
      { description: 'conjunta', date: '2026-11-19T12:00:00.000Z' },
      { description: 'pessoal-2', date: '2026-11-18T12:00:00.000Z', memberId: family.userId },
      { description: 'pessoal-fora', date: '2026-10-18T12:00:00.000Z', memberId: family.userId },
    ]);
    const query = {
      memberId: family.userId,
      from: '2026-11-01',
      to: '2026-11-30',
      limit: 1,
    };
    const first = await list(family.token, query);
    expect(descriptions(first.body)).toEqual(['pessoal-1']);
    const second = await list(family.token, {
      ...query,
      cursor: first.headers[NEXT_CURSOR] as string,
    });
    expect(descriptions(second.body)).toEqual(['pessoal-2']);
    expect(second.headers[NEXT_CURSOR]).toBeUndefined();
  });
});
