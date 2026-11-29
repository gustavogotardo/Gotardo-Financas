import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { PrismaModule, PrismaService } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { AuthModule } from '../auth/auth.module';
import { AccountsModule } from '../accounts/accounts.module';
import { ImportsModule } from '../imports/imports.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsCheckerService } from '../notifications/notifications-checker.service';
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

// Revisão #16: conta excluída em lançamentos e importações, mensagem de
// formato e conferência diária do saldo.
describe('Pequenos ajustes da revisão (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let checker: NotificationsCheckerService;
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
    return { token, familyId, userId };
  };

  const createAccount = async (token: string, name: string, openingBalance?: number) => {
    const res = await request(server())
      .post('/api/v1/accounts')
      .set(auth(token))
      .send({ name, type: 'CHECKING', ...(openingBalance !== undefined && { openingBalance }) });
    return (res.body as { id: string }).id;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        StorageModule,
        AuthModule,
        AccountsModule,
        ImportsModule,
        TransactionsModule,
        NotificationsModule,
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
    checker = moduleRef.get(NotificationsCheckerService);
  });

  afterAll(async () => {
    await expectBalancesConsistent(prisma, createdFamilies);
    await prisma.$transaction([
      prisma.notification.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.transaction.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.document.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.account.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.refreshToken.deleteMany({ where: { user: { familyId: { in: createdFamilies } } } }),
      prisma.user.deleteMany({ where: { familyId: { in: createdFamilies } } }),
      prisma.family.deleteMany({ where: { id: { in: createdFamilies } } }),
    ]);
    await app.close();
  });

  it('lançar, mover ou importar numa conta excluída dá 404', async () => {
    const family = await setupFamily('deleted-account');
    const alive = await createAccount(family.token, 'Viva');
    const deleted = await createAccount(family.token, 'Excluída');
    expect(
      (await request(server()).delete(`/api/v1/accounts/${deleted}`).set(auth(family.token)))
        .status,
    ).toBe(204);

    const create = await request(server())
      .post('/api/v1/transactions')
      .set(auth(family.token))
      .send({ accountId: deleted, description: 'Na excluída', amount: 10 });
    expect(create.status).toBe(404);

    const tx = await request(server())
      .post('/api/v1/transactions')
      .set(auth(family.token))
      .send({ accountId: alive, description: 'Na viva', amount: 10 });
    const move = await request(server())
      .patch(`/api/v1/transactions/${(tx.body as { id: string }).id}`)
      .set(auth(family.token))
      .send({ accountId: deleted });
    expect(move.status).toBe(404);

    const upload = await request(server())
      .post('/api/v1/imports')
      .set(auth(family.token))
      .field('accountId', deleted)
      .attach('file', Buffer.from('data,descricao,valor\n2026-11-10,Mercado,-10\n'), 'extrato.csv');
    expect(upload.status).toBe(404);
  });

  it('a mensagem de formato não suportado cita o PDF', async () => {
    const family = await setupFamily('format-message');
    const accountId = await createAccount(family.token, 'Conta');
    const upload = await request(server())
      .post('/api/v1/imports')
      .set(auth(family.token))
      .field('accountId', accountId)
      .attach('file', Buffer.from('texto'), 'notas.txt');
    expect(upload.status).toBe(400);
    expect((upload.body as { message: string }).message).toContain('PDF');
  });

  it('conferência diária do saldo: avisa os OWNERs quando diverge, sem corrigir', async () => {
    const family = await setupFamily('balance-audit');
    const member = await prisma.user.create({
      data: {
        familyId: family.familyId,
        email: `member-audit@${suffix}.e2e.gotardo`,
        name: 'Membro',
        passwordHash: 'x',
        role: 'MEMBER',
      },
    });
    const consistent = await createAccount(family.token, 'Certa', 100);
    const corrupted = await createAccount(family.token, 'Corrompida', 100);
    await request(server()).post('/api/v1/transactions').set(auth(family.token)).send({
      accountId: corrupted,
      description: 'Mercado',
      amount: 30,
      type: 'EXPENSE',
      status: 'CONFIRMED',
    });
    // Saldo certo seria 70; corrompe direto no banco.
    await prisma.account.update({ where: { id: corrupted }, data: { balance: 95 } });

    const now = new Date('2026-11-29T07:00:00.000Z');
    const mismatches = await checker.auditBalances(now, [family.familyId]);
    expect(mismatches).toEqual([
      expect.objectContaining({ accountId: corrupted, balance: '95', expected: '70' }),
    ]);

    const notifications = await prisma.notification.findMany({
      where: { familyId: family.familyId, type: 'BALANCE_MISMATCH' },
    });
    expect(notifications.map((n) => n.userId)).toEqual([family.userId]);
    expect(notifications[0]!.message).toContain('Corrompida');
    expect(notifications[0]!.dedupeKey).toBe(`BALANCE_MISMATCH:${corrupted}:2026-11-29`);
    expect(notifications.some((n) => n.userId === member.id)).toBe(false);

    // Nunca corrige sozinho, e não repete o aviso no mesmo dia.
    const after = await prisma.account.findUniqueOrThrow({ where: { id: corrupted } });
    expect(after.balance.toString()).toBe('95');
    await checker.auditBalances(now, [family.familyId]);
    expect(
      await prisma.notification.count({
        where: { familyId: family.familyId, type: 'BALANCE_MISMATCH' },
      }),
    ).toBe(1);
    const ok = await prisma.account.findUniqueOrThrow({ where: { id: consistent } });
    expect(ok.balance.toString()).toBe('100');

    // Desfaz a corrupção para a invariante do saldo no afterAll.
    await prisma.account.update({ where: { id: corrupted }, data: { balance: 70 } });
  });
});
