import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TransactionSource, TransactionStatus, TransactionType } from '@gotardo/db';
import { Queue, Worker } from 'bullmq';
import { extname } from 'node:path';
import type { AuthUser } from '../common/auth-user';
import { CategorySuggesterService } from '../ml/category-suggester.service';
import { PrismaService } from '../prisma/prisma.module';
import { StorageService } from '../storage/storage.service';
import { parseCsv, decodeText } from './parsers/csv';
import { parseOfx } from './parsers/ofx';
import { parseXlsx } from './parsers/xlsx';
import { parseItauPdf } from './parsers/pdf-itau';
import { normalizeDescription, type ParsedTransaction } from './parsers/types';

const ALLOWED_EXTENSIONS = new Set(['ofx', 'qfx', 'csv', 'xlsx', 'pdf']);
const MAX_FILE_SIZE = 5 * 1024 * 1024;
/** Tempo máximo de leitura de um arquivo (IMPORT_PARSE_TIMEOUT_MS). */
const DEFAULT_PARSE_TIMEOUT_MS = 60_000;
export const IMPORT_QUEUE = 'imports';

const DOCUMENT_SELECT = {
  id: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  status: true,
  errorMessage: true,
  createdAt: true,
} as const;

export type ImportJob = {
  documentId: string;
  familyId: string;
  accountId: string;
};

export type ImportRecord = Prisma.DocumentGetPayload<{ select: typeof DOCUMENT_SELECT }> & {
  transactionCount: number;
};

export type ImportDetail = ImportRecord & {
  transactions: {
    id: string;
    date: Date;
    description: string;
    amount: Prisma.Decimal;
    type: TransactionType;
    status: TransactionStatus;
  }[];
};

@Injectable()
export class ImportsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ImportsService.name);
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly suggester: CategorySuggesterService,
  ) {}

  /**
   * Sem `REDIS_URL` não há fila: o upload processa o arquivo na hora (dev e
   * e2e). Com Redis, a API enfileira; o Worker roda no mesmo processo, a não
   * ser que `IMPORT_WORKER=external`, quando quem processa é o `worker.ts`
   * (serviço `import-worker` do compose.prod.yaml), que chama `startWorker`.
   */
  async onModuleInit(): Promise<void> {
    const url = this.config.get<string>('REDIS_URL');
    if (!url) {
      return;
    }
    this.queue = new Queue(IMPORT_QUEUE, { connection: { url } });
    if (this.config.get<string>('IMPORT_WORKER') !== 'external') {
      this.startWorker();
    }
  }

  /** Começa a consumir a fila de importação neste processo. */
  startWorker(): void {
    const url = this.config.get<string>('REDIS_URL');
    if (!url) {
      throw new Error('REDIS_URL não definida: o worker de importação precisa do Redis');
    }
    if (this.worker) {
      return;
    }
    this.worker = new Worker(
      IMPORT_QUEUE,
      async (job) => {
        await this.process(job.data as ImportJob);
      },
      { connection: { url } },
    );
    this.worker.on('failed', (job, error) => {
      this.logger.error(`Job de importação ${job?.id} falhou: ${error.message}`);
    });
    this.logger.log('Worker de importação consumindo a fila');
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  get queueEnabled(): boolean {
    return Boolean(this.queue);
  }

  async upload(
    user: AuthUser,
    file: Express.Multer.File,
    accountId: string,
  ): Promise<ImportRecord> {
    if (!file) {
      throw new BadRequestException('Envie um arquivo');
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new BadRequestException('Arquivo maior que 5 MB');
    }
    const ext = extname(file.originalname).replace('.', '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(
        'Formato não suportado (use OFX/QFX, CSV, XLSX ou PDF do Itaú)',
      );
    }
    await this.ensureAccount(user, accountId);

    const storageKey = this.storage.keyFor(user.familyId, ext);
    await this.storage.put(storageKey, file.buffer, file.mimetype);
    const document = await this.prisma.document.create({
      data: {
        familyId: user.familyId,
        storageKey,
        originalName: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: file.size,
      },
      select: DOCUMENT_SELECT,
    });

    const job: ImportJob = { documentId: document.id, familyId: user.familyId, accountId };
    if (this.queue) {
      await this.queue.add('process', job);
    } else {
      await this.process(job);
    }
    return this.getById(user, document.id);
  }

  async process(job: ImportJob): Promise<void> {
    const { documentId, familyId, accountId } = job;
    const document = await this.prisma.document.findFirst({
      where: { id: documentId, familyId },
    });
    if (!document || document.status === 'PROCESSED') {
      return;
    }
    try {
      const buffer = await this.storage.get(document.storageKey);
      const ext = extname(document.storageKey).replace('.', '').toLowerCase();
      const parsed = await this.parseWithTimeout(ext, buffer);

      const existing = await this.findExistingKeys(familyId, accountId);
      const toCreate = parsed.filter((tx) => !existing.has(this.txKey(tx)));

      const suggestedCategoryIds = await this.suggester.suggestMany(
        familyId,
        toCreate.map((item) => item.description),
      );

      await this.prisma.$transaction(async (tx) => {
        await tx.document.update({
          where: { id: documentId },
          data: { status: 'PROCESSED', errorMessage: null },
        });
        if (toCreate.length > 0) {
          await tx.transaction.createMany({
            data: toCreate.map((item, index) => ({
              familyId,
              accountId,
              documentId,
              date: new Date(`${item.date}T12:00:00.000Z`),
              description: item.description,
              amount: item.amount,
              type: item.type,
              status: TransactionStatus.PENDING,
              source: TransactionSource.IMPORT,
              externalId: item.externalId ?? null,
              paymentMethod: item.paymentMethod ?? null,
              suggestedCategoryId: suggestedCategoryIds[index] ?? null,
            })),
          });
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha ao processar o arquivo';
      await this.prisma.document
        .update({
          where: { id: documentId },
          data: { status: 'FAILED', errorMessage: message },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  async list(user: AuthUser): Promise<ImportRecord[]> {
    const documents = await this.prisma.document.findMany({
      where: { familyId: user.familyId },
      select: DOCUMENT_SELECT,
      orderBy: { createdAt: 'desc' },
    });
    const counts = await this.prisma.transaction.groupBy({
      by: ['documentId'],
      where: { familyId: user.familyId, deletedAt: null, documentId: { not: null } },
      _count: { documentId: true },
    });
    const countByDoc = new Map(counts.map((row) => [row.documentId, row._count.documentId]));
    return documents.map((document) => ({
      ...document,
      transactionCount: countByDoc.get(document.id) ?? 0,
    }));
  }

  async getById(user: AuthUser, id: string): Promise<ImportDetail> {
    const document = await this.prisma.document.findFirst({
      where: { id, familyId: user.familyId },
      select: { ...DOCUMENT_SELECT, storageKey: true },
    });
    if (!document) {
      throw new NotFoundException('Importação não encontrada');
    }
    const transactions = await this.prisma.transaction.findMany({
      where: { documentId: id, deletedAt: null },
      select: {
        id: true,
        date: true,
        description: true,
        amount: true,
        type: true,
        status: true,
      },
      orderBy: { date: 'desc' },
    });
    const { storageKey: _storageKey, ...record } = document;
    return { ...record, transactionCount: transactions.length, transactions };
  }

  private async ensureAccount(user: AuthUser, accountId: string): Promise<void> {
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, familyId: user.familyId, deletedAt: null },
    });
    if (!account) {
      throw new NotFoundException('Conta não encontrada');
    }
  }

  /**
   * Lê o arquivo com prazo. XLSX e PDF são assíncronos e o prazo os
   * interrompe; CSV e OFX são síncronos e rápidos (no máximo 5 MB). Estourar o
   * prazo falha a importação com uma mensagem clara, em vez de prender o job.
   */
  private async parseWithTimeout(ext: string, buffer: Buffer): Promise<ParsedTransaction[]> {
    const timeoutMs = Number(
      this.config.get<string>('IMPORT_PARSE_TIMEOUT_MS') ?? DEFAULT_PARSE_TIMEOUT_MS,
    );
    const parse = async (): Promise<ParsedTransaction[]> => {
      if (ext === 'csv') return parseCsv(decodeText(buffer));
      if (ext === 'xlsx') return parseXlsx(buffer);
      // Só o extrato do Itaú por enquanto — ver parsers/pdf-itau.ts.
      if (ext === 'pdf') return parseItauPdf(buffer);
      return parseOfx(decodeText(buffer));
    };
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `A leitura do arquivo passou de ${Math.round(timeoutMs / 1000)} s e foi ` +
                'interrompida. Confira se é um extrato válido ou divida o arquivo.',
            ),
          ),
        timeoutMs,
      );
    });
    try {
      return await Promise.race([parse(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async findExistingKeys(familyId: string, accountId: string): Promise<Set<string>> {
    const rows = await this.prisma.transaction.findMany({
      where: { familyId, accountId, deletedAt: null },
      select: { externalId: true, date: true, amount: true, description: true },
    });
    const keys = new Set<string>();
    for (const row of rows) {
      if (row.externalId) {
        keys.add(`e:${row.externalId}`);
      }
      keys.add(
        `k:${row.date.toISOString().slice(0, 10)}:${Math.abs(Number(row.amount))}:${normalizeDescription(row.description)}`,
      );
    }
    return keys;
  }

  private txKey(tx: ParsedTransaction): string {
    if (tx.externalId) {
      return `e:${tx.externalId}`;
    }
    return `k:${tx.date}:${Math.abs(Number(tx.amount))}:${tx.description}`;
  }
}
