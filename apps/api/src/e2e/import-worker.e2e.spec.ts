import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { PrismaModule, PrismaService } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { AuthModule } from '../auth/auth.module';
import { AccountsModule } from '../accounts/accounts.module';
import { ImportsModule } from '../imports/imports.module';
import { IMPORT_QUEUE, ImportsService } from '../imports/imports.service';
import { join } from 'node:path';
import { PARSE_THREAD_ENTRY } from '../imports/parse-in-thread';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { expectBalancesConsistent } from './helpers/balance-invariant';

// Redis da stack de teste (compose.test.yaml, porta 6380).
const REDIS_URL = 'redis://localhost:6380';
process.env.DATABASE_URL =
  'postgresql://gotardo_test:gotardo_test@localhost:5433/gotardo_test?schema=public';
process.env.JWT_ACCESS_SECRET = 'e2e-jwt-secret';
process.env.JWT_ACCESS_TTL = '15m';
process.env.JWT_REFRESH_TTL = '30d';
process.env.REDIS_URL = REDIS_URL;
process.env.IMPORT_WORKER = 'external';
process.env.IMPORT_PARSE_TIMEOUT_MS = '8000';

const HANGING_ENTRY = join(__dirname, 'fixtures', 'hanging-parse.thread.ts');

type DocumentBody = { id: string; status: string; errorMessage: string | null };

// Revisão #13: com IMPORT_WORKER=external a API só enfileira; quem lê o arquivo
// é o processo do worker (worker.ts), aqui um contexto Nest separado com os
// mesmos módulos do WorkerModule. A leitura tem prazo.
describe('Worker de importação em processo separado (e2e)', () => {
  let app: INestApplication;
  let worker: TestingModule | undefined;
  let prisma: PrismaService;
  const suffix = randomUUID().slice(0, 8);
  const createdFamilies: string[] = [];

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const setup = async (tag: string) => {
    const reg = await request(server())
      .post('/api/v1/auth/register')
      .send({
        name: tag,
        email: `${tag}@${suffix}.e2e.gotardo`,
        password: 'senha-segura-123',
        familyName: `Família ${tag} ${suffix}`,
      });
    const token = (reg.body as { accessToken: string }).accessToken;
    const me = await request(server()).get('/api/v1/auth/me').set(auth(token));
    createdFamilies.push((me.body as { familyId: string }).familyId);
    const account = await request(server())
      .post('/api/v1/accounts')
      .set(auth(token))
      .send({ name: 'Conta', type: 'CHECKING' });
    return { token, accountId: (account.body as { id: string }).id };
  };

  const upload = (token: string, accountId: string, content: Buffer, name: string) =>
    request(server())
      .post('/api/v1/imports')
      .set(auth(token))
      .field('accountId', accountId)
      .attach('file', content, name);

  const waitForDocument = async (token: string, id: string): Promise<DocumentBody> => {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const res = await request(server()).get(`/api/v1/imports/${id}`).set(auth(token));
      const body = res.body as DocumentBody;
      if (body.status !== 'PENDING' || Date.now() > deadline) return body;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  const startWorkerProcess = async () => {
    worker = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        StorageModule,
        ImportsModule,
      ],
    })
      .overrideProvider(PARSE_THREAD_ENTRY)
      .useValue(HANGING_ENTRY)
      .compile();
    await worker.init();
    worker.get(ImportsService).startWorker();
  };

  beforeAll(async () => {
    // Jobs que sobraram de execuções anteriores não podem cair neste worker.
    const queue = new Queue(IMPORT_QUEUE, { connection: { url: REDIS_URL } });
    await queue.obliterate({ force: true });
    await queue.close();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        StorageModule,
        AuthModule,
        AccountsModule,
        ImportsModule,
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
    // Worker (BullMQ) e Queue da API seguram conexões ao Redis: fecham mesmo que
    // a invariante ou a limpeza falhe, senão o Jest avisa "worker process has
    // failed to exit gracefully" (revisão #d3).
    try {
      await expectBalancesConsistent(prisma, createdFamilies);
      await prisma.$transaction([
        prisma.transaction.deleteMany({ where: { familyId: { in: createdFamilies } } }),
        prisma.document.deleteMany({ where: { familyId: { in: createdFamilies } } }),
        prisma.account.deleteMany({ where: { familyId: { in: createdFamilies } } }),
        prisma.refreshToken.deleteMany({ where: { user: { familyId: { in: createdFamilies } } } }),
        prisma.user.deleteMany({ where: { familyId: { in: createdFamilies } } }),
        prisma.family.deleteMany({ where: { id: { in: createdFamilies } } }),
      ]);
    } finally {
      await worker?.close();
      await app.close();
      for (const key of ['REDIS_URL', 'IMPORT_WORKER', 'IMPORT_PARSE_TIMEOUT_MS']) {
        delete process.env[key];
      }
    }
  });

  it('a API só enfileira; o worker separado processa o CSV', async () => {
    const { token, accountId } = await setup('worker-csv');
    const csv = Buffer.from('data,descricao,valor\n2026-11-10,Mercado Bom Preço,-42.50\n');
    const res = await upload(token, accountId, csv, 'extrato.csv');
    expect(res.status).toBe(201);
    const id = (res.body as DocumentBody).id;

    // Sem worker no ar, o documento continua pendente.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const pending = await request(server()).get(`/api/v1/imports/${id}`).set(auth(token));
    expect((pending.body as DocumentBody).status).toBe('PENDING');

    await startWorkerProcess();
    expect((await waitForDocument(token, id)).status).toBe('PROCESSED');
    expect(await prisma.transaction.count({ where: { documentId: id } })).toBe(1);
  });

  it('leitura síncrona sem fim é interrompida no prazo e o worker segue processando', async () => {
    const { token, accountId } = await setup('worker-timeout');
    if (!worker) await startWorkerProcess();
    const started = Date.now();
    const res = await upload(token, accountId, Buffer.from('não importa'), 'extrato.xlsx');
    expect(res.status).toBe(201);
    const id = (res.body as DocumentBody).id;

    // Durante a leitura travada, o processo continua respondendo.
    const during = await request(server()).get(`/api/v1/imports/${id}`).set(auth(token));
    expect((during.body as DocumentBody).status).toBe('PENDING');

    const done = await waitForDocument(token, id);
    expect(done.status).toBe('FAILED');
    expect(done.errorMessage).toMatch(/passou de 8 s e foi interrompida/);
    expect(Date.now() - started).toBeLessThan(15_000);

    // O mesmo worker processa o upload seguinte normalmente.
    const csv = Buffer.from('data,descricao,valor\n2026-11-11,Padaria,-9.90\n');
    const next = await upload(token, accountId, csv, 'seguinte.csv');
    expect((await waitForDocument(token, (next.body as DocumentBody).id)).status).toBe('PROCESSED');
  });
});
