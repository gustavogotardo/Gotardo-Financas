import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaModule, PrismaService } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { AccountsModule } from '../accounts/accounts.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { ReportsModule } from '../reports/reports.module';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { expectBalancesConsistent } from './helpers/balance-invariant';

process.env.DATABASE_URL =
  'postgresql://gotardo_test:gotardo_test@localhost:5433/gotardo_test?schema=public';
process.env.JWT_ACCESS_SECRET = 'e2e-jwt-secret';
process.env.JWT_ACCESS_TTL = '15m';
process.env.JWT_REFRESH_TTL = '30d';

type TokensResponse = { accessToken: string };
type MeResponse = { familyId: string };
type TxResponse = { id: string; description: string; date: string };
type CashflowResponse = { income: string; expense: string };
type CategoryRow = { categoryName: string; total: string };
type PaymentRow = { method: string | null; expense: string; count: number };
type StatementResponse = { transactions: Array<{ description: string }> };

const MIGRATIONS_DIR = join(__dirname, '../../../../packages/db/prisma/migrations');

// Só o Date é falso: timers, nextTick etc. continuam reais (supertest e pg dependem deles).
const REAL_TIMERS = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
] as const;

// Revisão #h: a data de uma transação é um dia de calendário, gravado às
// 12:00 UTC; relatórios e GET /transactions filtram por dias inteiros.
describe('Datas como dia de calendário (e2e)', () => {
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
    const { familyId } = meRes.body as MeResponse;
    createdFamilies.push(familyId);
    const account = await request(server())
      .post('/api/v1/accounts')
      .set(auth(token))
      .send({ name: 'Conta', type: 'CHECKING' });
    return { token, familyId, accountId: (account.body as { id: string }).id };
  };

  const month = (from: string, to: string) => ({ from, to });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        AuthModule,
        AccountsModule,
        TransactionsModule,
        ReportsModule,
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
    jest.useRealTimers();
    await prisma.$transaction([
      prisma.transaction.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.category.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.account.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.notification.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.refreshToken.deleteMany({ where: { user: { familyId: { in: createdFamilies } } } }),
      prisma.user.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.family.deleteMany({ where: { id: { in: createdFamilies } } }),
    ]);
    await app.close();
  });

  it.each([
    {
      label: 'último dia do mês',
      day: '2026-11-30',
      inside: month('2026-11-01', '2026-11-30'),
      outside: month('2026-12-01', '2026-12-31'),
    },
    {
      label: 'primeiro dia do mês',
      day: '2026-12-01',
      inside: month('2026-12-01', '2026-12-31'),
      outside: month('2026-11-01', '2026-11-30'),
    },
  ])(
    '$label: entra em todos os relatórios e na lista do mês, e não no vizinho',
    async ({ day, inside, outside }) => {
      const family = await setupFamily(`edge-${day}`);
      const category = await prisma.category.create({
        data: { familyId: family.familyId, name: 'Mercado' },
      });
      const created = await request(server())
        .post('/api/v1/transactions')
        .set(auth(family.token))
        .send({
          accountId: family.accountId,
          categoryId: category.id,
          description: `Compra ${day}`,
          amount: 80,
          type: 'EXPENSE',
          status: 'CONFIRMED',
          paymentMethod: 'PIX',
          date: day,
        });
      expect(created.status).toBe(201);
      expect((created.body as TxResponse).date).toBe(`${day}T12:00:00.000Z`);

      const read = async (range: { from: string; to: string }) => {
        const get = (path: string) =>
          request(server()).get(`/api/v1${path}`).query(range).set(auth(family.token));
        const [cashflow, categories, payments, statement, list] = await Promise.all([
          get('/reports/cashflow'),
          get('/reports/expenses-by-category'),
          get('/reports/payment-methods'),
          get(`/reports/account-statement/${family.accountId}`),
          get('/transactions'),
        ]);
        for (const res of [cashflow, categories, payments, statement, list]) {
          expect(res.status).toBe(200);
        }
        return {
          cashflowExpense: (cashflow.body as CashflowResponse).expense,
          categories: (categories.body as CategoryRow[]).map((r) => [r.categoryName, r.total]),
          pix: (payments.body as PaymentRow[]).find((r) => r.method === 'PIX')?.count ?? 0,
          statement: (statement.body as StatementResponse).transactions.map((t) => t.description),
          list: (list.body as TxResponse[]).map((t) => t.description),
        };
      };

      expect(await read(inside)).toEqual({
        cashflowExpense: '80',
        categories: [['Mercado', '80']],
        pix: 1,
        statement: [`Compra ${day}`],
        list: [`Compra ${day}`],
      });
      expect(await read(outside)).toEqual({
        cashflowExpense: '0',
        categories: [],
        pix: 0,
        statement: [],
        list: [],
      });
    },
  );

  it('data/hora recebida vale pelo dia em Brasília e é gravada às 12:00 UTC', async () => {
    const family = await setupFamily('received');
    const create = (date: string) =>
      request(server())
        .post('/api/v1/transactions')
        .set(auth(family.token))
        .send({ accountId: family.accountId, description: date, amount: 1, date });
    // 30/11 23:30 em Brasília (01/12 02:30 UTC) e 01/12 00:30 em Brasília.
    expect(((await create('2026-12-01T02:30:00.000Z')).body as TxResponse).date).toBe(
      '2026-11-30T12:00:00.000Z',
    );
    expect(((await create('2026-12-01T03:30:00.000Z')).body as TxResponse).date).toBe(
      '2026-12-01T12:00:00.000Z',
    );
    const tx = (await create('2026-11-10')).body as TxResponse;
    const updated = await request(server())
      .patch(`/api/v1/transactions/${tx.id}`)
      .set(auth(family.token))
      .send({ date: '2026-11-20T23:59:00-03:00' });
    expect((updated.body as TxResponse).date).toBe('2026-11-20T12:00:00.000Z');
    const invalid = await create('2026-02-30');
    expect(invalid.status).toBe(400);
  });

  it('ajuste de saldo às 23:30 de Brasília fica nesse dia, não no seguinte', async () => {
    // 30/11/2026 23:30 em Brasília = 01/12/2026 02:30 UTC. O token nasce no
    // mesmo relógio falso (com o relógio real ele já teria vencido nessa hora).
    jest.useFakeTimers({ doNotFake: [...REAL_TIMERS], now: new Date('2026-12-01T02:30:00.000Z') });
    let family: Awaited<ReturnType<typeof setupFamily>>;
    try {
      family = await setupFamily('late-adjust');
      const res = await request(server())
        .post(`/api/v1/accounts/${family.accountId}/balance-adjustment`)
        .set(auth(family.token))
        .send({ balance: 250 });
      expect(res.status).toBe(201);
    } finally {
      jest.useRealTimers();
    }
    const adjustment = await prisma.transaction.findFirstOrThrow({
      where: { familyId: family.familyId, source: 'ADJUSTMENT' },
    });
    expect(adjustment.date.toISOString()).toBe('2026-11-30T12:00:00.000Z');

    const statement = (range: { from: string; to: string }) =>
      request(server())
        .get(`/api/v1/reports/account-statement/${family.accountId}`)
        .query(range)
        .set(auth(family.token));
    const nov = await statement(month('2026-11-30', '2026-11-30'));
    expect((nov.body as StatementResponse).transactions.map((t) => t.description)).toEqual([
      'Ajuste de saldo',
    ]);
    const dec = await statement(month('2026-12-01', '2026-12-01'));
    expect((dec.body as StatementResponse).transactions).toEqual([]);
  });

  it.each([
    [
      'relatório com data/hora em vez de dia',
      '/reports/cashflow',
      { from: '2026-11-01T00:00:00.000Z' },
    ],
    [
      'relatório com from depois de to',
      '/reports/cashflow',
      { from: '2026-11-30', to: '2026-11-01' },
    ],
    ['relatório com dia inexistente', '/reports/expenses-by-category', { to: '2026-02-30' }],
    ['lista com data/hora em vez de dia', '/transactions', { to: '2026-11-30T23:59:59.999Z' }],
    ['lista com from depois de to', '/transactions', { from: '2026-12-01', to: '2026-11-30' }],
  ])('400 para %s', async (_label, path, query) => {
    const family = await setupFamily(`invalid-${randomUUID().slice(0, 6)}`);
    const res = await request(server()).get(`/api/v1${path}`).query(query).set(auth(family.token));
    expect(res.status).toBe(400);
  });

  it('migration leva para 12:00 UTC pelo dia em Brasília', async () => {
    const dir = readdirSync(MIGRATIONS_DIR).find((name) =>
      name.endsWith('_transaction_dates_at_noon'),
    );
    expect(dir).toBeDefined();
    const sql = readFileSync(join(MIGRATIONS_DIR, dir!, 'migration.sql'), 'utf8');

    const cases: Array<[string, string]> = [
      ['2026-12-01T02:30:00.000Z', '2026-11-30T12:00:00.000Z'], // 30/11 23:30 em Brasília
      ['2026-12-01T03:30:00.000Z', '2026-12-01T12:00:00.000Z'], // 01/12 00:30 em Brasília
      ['2026-11-15T12:00:00.000Z', '2026-11-15T12:00:00.000Z'], // já no meio-dia: não muda
      ['2026-11-15T14:59:59.999Z', '2026-11-15T12:00:00.000Z'],
    ];
    // Tabela temporária com o mesmo nome: o pg_temp vem antes do public na
    // busca, então o UPDATE da migration (sem schema) só mexe nela, sem tocar
    // nas linhas dos outros specs que rodam em paralelo.
    const migrated = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        'CREATE TEMP TABLE "Transaction" (LIKE public."Transaction" INCLUDING DEFAULTS) ON COMMIT DROP',
      );
      for (const [i, [date]] of cases.entries()) {
        await tx.$executeRawUnsafe(
          `INSERT INTO "Transaction" (id, "familyId", "accountId", description, amount, date, "updatedAt")
           VALUES ($1, 'f', 'a', 'migração', 1, $2::timestamp, now())`,
          `case-${i}`,
          date.replace('Z', ''),
        );
      }
      await tx.$executeRawUnsafe(sql);
      return tx.$queryRawUnsafe<Array<{ id: string; date: Date }>>(
        'SELECT id, date FROM "Transaction" ORDER BY id',
      );
    });
    expect(migrated.map((row) => row.date.toISOString())).toEqual(cases.map(([, after]) => after));
  });
});
