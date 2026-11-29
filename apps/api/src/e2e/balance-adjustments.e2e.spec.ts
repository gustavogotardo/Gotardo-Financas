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
import { AccountsService } from '../accounts/accounts.service';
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
type MeResponse = { id: string; familyId: string };
type AccountResponse = { id: string; balance: string };
type TransactionResponse = {
  id: string;
  description: string;
  amount: string;
  type: string;
  status: string;
  source: string;
};
type CashflowResponse = { income: string; expense: string; net: string };
type CategoryRow = { total: string };
type PaymentMethodRow = { income: string; expense: string; count: number };
type AnomalyRow = { transactionId: string };
type HealthResponse = { savingsRate: { value: string } };

// Revisão #8: "Saldo inicial" e "Ajuste de saldo" são transações com
// source ADJUSTMENT. Mudam o saldo da conta, mas não são receita nem despesa:
// ficam fora do fluxo de caixa, das categorias, das formas de pagamento, das
// anomalias e dos indicadores de saúde.
describe('Saldo inicial e ajuste de saldo (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let accountsService: AccountsService;
  const suffix = randomUUID().slice(0, 8);
  const domain = `${suffix}.e2e.gotardo`;
  const createdFamilies: string[] = [];

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const setupFamily = async (tag: string) => {
    const reg = await request(server())
      .post('/api/v1/auth/register')
      .send({
        name: tag,
        email: `${tag}@${domain}`,
        password: 'senha-segura-123',
        familyName: `Família ${tag} ${suffix}`,
      });
    const { accessToken } = reg.body as TokensResponse;
    const meRes = await request(server()).get('/api/v1/auth/me').set(auth(accessToken));
    createdFamilies.push((meRes.body as MeResponse).familyId);
    return accessToken;
  };

  const createAccount = (token: string, body: Record<string, unknown> = {}) =>
    request(server())
      .post('/api/v1/accounts')
      .set(auth(token))
      .send({ name: 'Conta corrente', type: 'CHECKING', ...body });

  const createConfirmed = (token: string, accountId: string, body: Record<string, unknown>) =>
    request(server())
      .post('/api/v1/transactions')
      .set(auth(token))
      .send({ accountId, status: 'CONFIRMED', date: new Date().toISOString(), ...body });

  const adjustBalance = (token: string, accountId: string, balance: number) =>
    request(server())
      .post(`/api/v1/accounts/${accountId}/balance-adjustment`)
      .set(auth(token))
      .send({ balance });

  const get = async <T>(token: string, path: string): Promise<T> => {
    const res = await request(server()).get(`/api/v1${path}`).set(auth(token));
    expect(res.status).toBe(200);
    return res.body as T;
  };

  const balanceOf = async (token: string, accountId: string) =>
    (await get<AccountResponse>(token, `/accounts/${accountId}`)).balance;

  const transactionsOf = (token: string) => get<TransactionResponse[]>(token, '/transactions');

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
    accountsService = moduleRef.get(AccountsService);
  });

  /**
   * Segura cada leitura da conta em `adjustBalance` até `count` requisições
   * terem lido, para que todas partam do mesmo saldo (sem isso o Postgres
   * costuma serializá-las e a corrida não acontece).
   */
  const raceAfterRead = (count: number): (() => void) => {
    const original = accountsService.getById.bind(accountsService);
    let reads = 0;
    let release!: () => void;
    const allRead = new Promise<void>((resolve) => (release = resolve));
    const spy = jest.spyOn(accountsService, 'getById').mockImplementation(async (...args) => {
      const record = await original(...args);
      reads += 1;
      if (reads >= count) release();
      await allRead;
      return record;
    });
    return () => spy.mockRestore();
  };

  afterAll(async () => {
    await expectBalancesConsistent(prisma, createdFamilies);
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

  it('conta criada com saldo inicial: o saldo reflete o valor, mas o fluxo de caixa e a saúde do mês não', async () => {
    const token = await setupFamily('opening-positive');
    const created = await createAccount(token, { openingBalance: 5000 });
    expect(created.status).toBe(201);
    const accountId = (created.body as AccountResponse).id;
    expect((created.body as AccountResponse).balance).toBe('5000');

    const [opening] = await transactionsOf(token);
    expect(opening).toMatchObject({
      description: 'Saldo inicial',
      amount: '5000',
      type: 'INCOME',
      status: 'CONFIRMED',
      source: 'ADJUSTMENT',
    });

    await createConfirmed(token, accountId, {
      description: 'Salário',
      amount: 1000,
      type: 'INCOME',
    });
    await createConfirmed(token, accountId, {
      description: 'Mercado',
      amount: 400,
      type: 'EXPENSE',
    });
    expect(await balanceOf(token, accountId)).toBe('5600');

    const cashflow = await get<CashflowResponse>(token, '/reports/cashflow');
    expect(cashflow).toMatchObject({ income: '1000', expense: '400', net: '600' });
    // (1000 - 400) / 1000. Contando o saldo inicial como receita daria 93.3.
    const health = await get<HealthResponse>(token, '/reports/health-indicators');
    expect(health.savingsRate.value).toBe('60.0');
  });

  it('saldo inicial negativo vira ajuste de despesa fora de categorias, formas de pagamento e anomalias', async () => {
    const token = await setupFamily('opening-negative');
    const created = await createAccount(token, { openingBalance: -300 });
    expect(created.status).toBe(201);
    const accountId = (created.body as AccountResponse).id;
    expect(await balanceOf(token, accountId)).toBe('-300');

    const [opening] = await transactionsOf(token);
    expect(opening).toMatchObject({ amount: '300', type: 'EXPENSE', source: 'ADJUSTMENT' });

    expect(await get<CashflowResponse>(token, '/reports/cashflow')).toMatchObject({
      income: '0',
      expense: '0',
    });
    expect(await get<CategoryRow[]>(token, '/reports/expenses-by-category')).toEqual([]);
    expect(await get<PaymentMethodRow[]>(token, '/reports/payment-methods')).toEqual([]);
    expect(await get<AnomalyRow[]>(token, '/reports/anomalies')).toEqual([]);
  });

  it('saldo inicial zero ou ausente não cria transação', async () => {
    const token = await setupFamily('opening-zero');
    expect((await createAccount(token, { openingBalance: 0 })).status).toBe(201);
    expect((await createAccount(token, { name: 'Poupança', type: 'SAVINGS' })).status).toBe(201);
    expect(await transactionsOf(token)).toEqual([]);
  });

  it('ajuste de saldo lança a diferença como ADJUSTMENT e não entra nos relatórios', async () => {
    const token = await setupFamily('adjust');
    const accountId = ((await createAccount(token)).body as AccountResponse).id;
    await createConfirmed(token, accountId, {
      description: 'Salário',
      amount: 1000,
      type: 'INCOME',
    });
    await createConfirmed(token, accountId, {
      description: 'Mercado',
      amount: 400,
      type: 'EXPENSE',
    });
    expect(await balanceOf(token, accountId)).toBe('600');

    const down = await adjustBalance(token, accountId, 250);
    expect(down.status).toBe(201);
    expect((down.body as AccountResponse).balance).toBe('250');

    const up = await adjustBalance(token, accountId, 1000);
    expect(up.status).toBe(201);
    expect((up.body as AccountResponse).balance).toBe('1000');
    expect(await balanceOf(token, accountId)).toBe('1000');

    const adjustments = (await transactionsOf(token))
      .filter((tx) => tx.source === 'ADJUSTMENT')
      .map((tx) => ({ description: tx.description, amount: tx.amount, type: tx.type }));
    expect(adjustments).toEqual(
      expect.arrayContaining([
        { description: 'Ajuste de saldo', amount: '350', type: 'EXPENSE' },
        { description: 'Ajuste de saldo', amount: '750', type: 'INCOME' },
      ]),
    );
    expect(adjustments).toHaveLength(2);

    expect(await get<CashflowResponse>(token, '/reports/cashflow')).toMatchObject({
      income: '1000',
      expense: '400',
    });
    const byCategory = await get<CategoryRow[]>(token, '/reports/expenses-by-category');
    expect(byCategory.map((row) => row.total)).toEqual(['400']);
    const byMethod = await get<PaymentMethodRow[]>(token, '/reports/payment-methods');
    expect(byMethod).toEqual([
      expect.objectContaining({ income: '1000', expense: '400', count: 2 }),
    ]);
    const anomalies = await get<AnomalyRow[]>(token, '/reports/anomalies');
    expect(anomalies).toHaveLength(2);
    const health = await get<HealthResponse>(token, '/reports/health-indicators');
    expect(health.savingsRate.value).toBe('60.0');
  });

  it('ajuste para o saldo atual não cria transação', async () => {
    const token = await setupFamily('adjust-same');
    const accountId = (
      (await createAccount(token, { openingBalance: 100 })).body as AccountResponse
    ).id;
    const res = await adjustBalance(token, accountId, 100);
    expect(res.status).toBe(201);
    expect((res.body as AccountResponse).balance).toBe('100');
    expect(await transactionsOf(token)).toHaveLength(1);
  });

  it('dois ajustes simultâneos: um recebe 409 e só a diferença do outro é lançada', async () => {
    const token = await setupFamily('adjust-race');
    const accountId = (
      (await createAccount(token, { openingBalance: 100 })).body as AccountResponse
    ).id;

    const restore = raceAfterRead(2);
    const results = await Promise.all([
      adjustBalance(token, accountId, 300),
      adjustBalance(token, accountId, 900),
    ]).finally(restore);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const winner = results.find((r) => r.status === 201);
    const conflict = results.find((r) => r.status === 409);
    expect((conflict?.body as { message?: string }).message).toContain('saldo da conta mudou');
    const finalBalance = (winner?.body as AccountResponse).balance;
    expect(['300', '900']).toContain(finalBalance);
    expect(await balanceOf(token, accountId)).toBe(finalBalance);

    const adjustments = (await transactionsOf(token)).filter(
      (tx) => tx.description === 'Ajuste de saldo',
    );
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0]?.amount).toBe(String(Number(finalBalance) - 100));
  });

  describe('ADJUSTMENT só nasce pelas rotas de conta (revisão #b)', () => {
    const patchTx = (token: string, id: string, body: Record<string, unknown>) =>
      request(server()).patch(`/api/v1/transactions/${id}`).set(auth(token)).send(body);
    const messageOf = (body: unknown) => JSON.stringify((body as { message?: unknown }).message);

    it('criar transação com source ADJUSTMENT retorna 400', async () => {
      const token = await setupFamily('block-create');
      const accountId = ((await createAccount(token)).body as AccountResponse).id;
      const res = await createConfirmed(token, accountId, {
        description: 'Saldo inicial',
        amount: 100,
        type: 'INCOME',
        source: 'ADJUSTMENT',
      });
      expect(res.status).toBe(400);
      expect(messageOf(res.body)).toContain('rotas de conta');
      expect(await balanceOf(token, accountId)).toBe('0');
      expect(await transactionsOf(token)).toEqual([]);
    });

    it('mudar MANUAL para ADJUSTMENT retorna 400', async () => {
      const token = await setupFamily('block-to-adj');
      const accountId = ((await createAccount(token)).body as AccountResponse).id;
      const tx = await createConfirmed(token, accountId, {
        description: 'Mercado',
        amount: 50,
        type: 'EXPENSE',
      });
      const res = await patchTx(token, (tx.body as TransactionResponse).id, {
        source: 'ADJUSTMENT',
      });
      expect(res.status).toBe(400);
      expect(messageOf(res.body)).toContain('rotas de conta');
      const [stored] = await transactionsOf(token);
      expect(stored?.source).toBe('MANUAL');
    });

    it('mudar ADJUSTMENT para MANUAL retorna 400', async () => {
      const token = await setupFamily('block-from-adj');
      await createAccount(token, { openingBalance: 100 });
      const [opening] = await transactionsOf(token);
      const res = await patchTx(token, opening?.id ?? '', { source: 'MANUAL' });
      expect(res.status).toBe(400);
      expect(messageOf(res.body)).toContain('origem de um ajuste');
      const [stored] = await transactionsOf(token);
      expect(stored?.source).toBe('ADJUSTMENT');
    });

    it('editar o valor e excluir um ajuste continuam permitidos', async () => {
      const token = await setupFamily('edit-adj');
      const accountId = (
        (await createAccount(token, { openingBalance: 100 })).body as AccountResponse
      ).id;
      const [opening] = await transactionsOf(token);
      const id = opening?.id ?? '';

      const edit = await patchTx(token, id, { amount: 150 });
      expect(edit.status).toBe(200);
      expect((edit.body as TransactionResponse).source).toBe('ADJUSTMENT');
      expect(await balanceOf(token, accountId)).toBe('150');

      const del = await request(server()).delete(`/api/v1/transactions/${id}`).set(auth(token));
      expect(del.status).toBe(204);
      expect(await balanceOf(token, accountId)).toBe('0');
    });
  });

  it('ajuste em conta de outra família retorna 404 e não muda o saldo', async () => {
    const ownerToken = await setupFamily('adjust-owner');
    const otherToken = await setupFamily('adjust-other');
    const accountId = (
      (await createAccount(ownerToken, { openingBalance: 100 })).body as AccountResponse
    ).id;

    const res = await adjustBalance(otherToken, accountId, 999);
    expect(res.status).toBe(404);
    expect(await balanceOf(ownerToken, accountId)).toBe('100');
  });
});
