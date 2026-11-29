import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, TransactionSource, TransactionStatus, TransactionType } from '@gotardo/db';
import { PrismaService } from '../prisma/prisma.module';
import { CategorySuggesterService } from '../ml/category-suggester.service';
import { addMonthsUtc } from '../common/date-utils';
import { dayRange, todayAsTransactionDate } from '../common/calendar-date';
import type { AuthUser } from '../common/auth-user';
import type { CreateTransactionDto } from './dto/create-transaction.dto';
import type { UpdateTransactionDto } from './dto/update-transaction.dto';
import {
  DEFAULT_TRANSACTIONS_LIMIT,
  type ListTransactionsQueryDto,
} from './dto/list-transactions-query.dto';
import { decodeTransactionCursor, encodeTransactionCursor } from './transactions-cursor';

const TX_INCLUDE = {
  account: { select: { id: true, name: true, type: true, currency: true } },
  category: { select: { id: true, name: true, parentId: true } },
  suggestedCategory: { select: { id: true, name: true } },
  member: { select: { id: true, name: true } },
} as const;

export type TransactionRecord = Prisma.TransactionGetPayload<{ include: typeof TX_INCLUDE }>;

const CONCURRENT_CHANGE_MESSAGE =
  'A transação foi alterada por outra operação. Recarregue e tente de novo.';

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly suggester: CategorySuggesterService,
  ) {}

  /**
   * Uma página de transações da família, da mais recente para a mais antiga
   * (data, depois id, para a ordem ser estável entre páginas). Nunca devolve
   * mais que `limit` linhas; `nextCursor` é null na última página.
   */
  async list(
    user: AuthUser,
    query: ListTransactionsQueryDto = {},
  ): Promise<{ items: TransactionRecord[]; nextCursor: string | null }> {
    const limit = query.limit ?? DEFAULT_TRANSACTIONS_LIMIT;
    const after = query.cursor ? decodeTransactionCursor(query.cursor) : null;
    const date = dayRange(query.from, query.to);
    const rows = await this.prisma.transaction.findMany({
      where: {
        familyId: user.familyId,
        deletedAt: null,
        ...(query.memberId && { memberId: query.memberId }),
        ...(Object.keys(date).length > 0 && { date }),
        ...(after && {
          OR: [{ date: { lt: after.date } }, { date: after.date, id: { lt: after.id } }],
        }),
      },
      include: TX_INCLUDE,
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    const nextCursor =
      rows.length > limit && last
        ? encodeTransactionCursor({ date: last.date, id: last.id })
        : null;
    return { items, nextCursor };
  }

  async create(user: AuthUser, dto: CreateTransactionDto): Promise<TransactionRecord> {
    await this.ensureAccount(user, dto.accountId);
    await this.ensureOptionalRefs(
      user,
      dto.categoryId,
      dto.envelopeId,
      dto.incomeSourceId,
      dto.memberId,
    );
    // O DTO recusa source ADJUSTMENT, então toda transação criada aqui é
    // receita/despesa de verdade e pode receber sugestão de categoria.
    const suggestedCategoryId = dto.categoryId
      ? undefined
      : await this.suggester.suggest(user.familyId, dto.description);

    if (dto.installments && dto.installments >= 2) {
      if (Math.floor(Math.round(dto.amount * 100) / dto.installments) < 1) {
        throw new BadRequestException('Valor muito baixo para o número de parcelas informado');
      }
      return this.createInstallments(user, dto, suggestedCategoryId);
    }

    const type = dto.type ?? TransactionType.EXPENSE;
    const status = dto.status ?? TransactionStatus.PENDING;
    const delta = this.balanceDelta(type, new Prisma.Decimal(dto.amount));
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.transaction.create({
        data: {
          familyId: user.familyId,
          accountId: dto.accountId,
          categoryId: dto.categoryId,
          suggestedCategoryId,
          envelopeId: dto.envelopeId,
          incomeSourceId: dto.incomeSourceId,
          memberId: dto.memberId,
          description: dto.description,
          amount: dto.amount,
          type,
          status,
          source: dto.source ?? TransactionSource.MANUAL,
          paymentMethod: dto.paymentMethod,
          date: dto.date ?? todayAsTransactionDate(),
        },
        include: TX_INCLUDE,
      });
      if (status === TransactionStatus.CONFIRMED) {
        await this.applyDelta(tx, dto.accountId, delta);
      }
      return created;
    });
  }

  /**
   * Cria uma compra parcelada como N transações PENDING vinculadas por
   * `installmentGroupId`. Nenhuma delta de saldo é aplicado na criação, já
   * que todas as parcelas nascem PENDING (mesmo comportamento do fluxo
   * PENDING de uma transação avulsa). Retorna a primeira parcela.
   */
  private async createInstallments(
    user: AuthUser,
    dto: CreateTransactionDto,
    suggestedCategoryId: string | null | undefined,
  ): Promise<TransactionRecord> {
    const total = dto.installments!;
    const amounts = this.splitAmount(dto.amount, total);
    const baseDate = dto.date ?? todayAsTransactionDate();
    const type = dto.type ?? TransactionType.EXPENSE;
    const installmentGroupId = randomUUID();

    // Até 60 parcelas, uma escrita cada: o limite padrão de 5 s da transação
    // interativa não basta com o banco carregado.
    return this.prisma.$transaction(
      async (tx) => {
        let first: TransactionRecord | undefined;
        for (let i = 0; i < total; i++) {
          const installmentNumber = i + 1;
          const created = await tx.transaction.create({
            data: {
              familyId: user.familyId,
              accountId: dto.accountId,
              categoryId: dto.categoryId,
              suggestedCategoryId,
              envelopeId: dto.envelopeId,
              incomeSourceId: dto.incomeSourceId,
              memberId: dto.memberId,
              description: dto.description,
              amount: amounts[i]!,
              type,
              status: TransactionStatus.PENDING,
              source: dto.source ?? TransactionSource.MANUAL,
              paymentMethod: dto.paymentMethod,
              date: addMonthsUtc(baseDate, i),
              installmentNumber,
              installmentTotal: total,
              installmentGroupId,
            },
            include: TX_INCLUDE,
          });
          if (installmentNumber === 1) {
            first = created;
          }
        }
        return first!;
      },
      { timeout: 15_000 },
    );
  }

  async getById(user: AuthUser, id: string): Promise<TransactionRecord> {
    const tx = await this.prisma.transaction.findFirst({
      where: { id, familyId: user.familyId, deletedAt: null },
      include: TX_INCLUDE,
    });
    if (!tx) {
      throw new NotFoundException('Transação não encontrada');
    }
    return tx;
  }

  async update(user: AuthUser, id: string, dto: UpdateTransactionDto): Promise<TransactionRecord> {
    const current = await this.getById(user, id);
    // Um ajuste pode ter valor, data etc. editados, mas não deixa de ser
    // ajuste: virar MANUAL o faria entrar nos relatórios como receita/despesa.
    if (current.source === TransactionSource.ADJUSTMENT && dto.source !== undefined) {
      throw new BadRequestException('A origem de um ajuste de saldo não pode ser alterada.');
    }
    const nextAccountId = dto.accountId ?? current.accountId;
    const nextType = dto.type ?? current.type;
    const nextStatus = dto.status ?? current.status;
    const nextAmount = new Prisma.Decimal(dto.amount ?? Number(current.amount));
    if (nextAccountId !== current.accountId) {
      await this.ensureAccount(user, nextAccountId);
    }
    await this.ensureOptionalRefs(
      user,
      dto.categoryId ?? current.categoryId,
      dto.envelopeId ?? current.envelopeId,
      dto.incomeSourceId ?? current.incomeSourceId,
      dto.memberId ?? current.memberId,
    );
    const wasConfirmed = current.status === TransactionStatus.CONFIRMED;
    const willBeConfirmed = nextStatus === TransactionStatus.CONFIRMED;
    const oldDelta = this.balanceDelta(current.type, new Prisma.Decimal(Number(current.amount)));
    const newDelta = this.balanceDelta(nextType, nextAmount);

    // Campos compartilhados de parcelamento: description/categoryId/envelopeId/
    // incomeSourceId/paymentMethod propagam para as parcelas irmãs PENDING
    // (amount/date/status/type/accountId são legitimamente por parcela e nunca
    // propagam).
    const sharedChanges: Prisma.TransactionUncheckedUpdateManyInput = {};
    if (dto.description !== undefined) {
      sharedChanges.description = dto.description;
    }
    if (dto.categoryId !== undefined) {
      sharedChanges.categoryId = dto.categoryId;
    }
    if (dto.envelopeId !== undefined) {
      sharedChanges.envelopeId = dto.envelopeId;
    }
    if (dto.incomeSourceId !== undefined) {
      sharedChanges.incomeSourceId = dto.incomeSourceId;
    }
    if (dto.memberId !== undefined) {
      sharedChanges.memberId = dto.memberId;
    }
    if (dto.paymentMethod !== undefined) {
      sharedChanges.paymentMethod = dto.paymentMethod;
    }
    const hasSharedChanges = Object.keys(sharedChanges).length > 0;

    return this.prisma.$transaction(async (tx) => {
      // Trava otimista: `current` foi lido fora do $transaction, então só
      // gravamos (e aplicamos os deltas de saldo) se ninguém mudou a transação
      // desde a leitura. Um pedido concorrente fica esperando a trava da linha e,
      // quando a reavalia, já vê outro `updatedAt` -> count 0 -> 409.
      const res = await tx.transaction.updateMany({
        where: { id, familyId: user.familyId, deletedAt: null, updatedAt: current.updatedAt },
        data: {
          description: dto.description,
          accountId: dto.accountId,
          categoryId: dto.categoryId,
          envelopeId: dto.envelopeId,
          incomeSourceId: dto.incomeSourceId,
          memberId: dto.memberId,
          date: dto.date,
          type: dto.type,
          status: dto.status,
          source: dto.source,
          paymentMethod: dto.paymentMethod,
          ...(dto.amount !== undefined && { amount: dto.amount }),
        },
      });
      if (res.count === 0) {
        throw new ConflictException(CONCURRENT_CHANGE_MESSAGE);
      }
      if (wasConfirmed) {
        await this.applyDelta(tx, current.accountId, oldDelta.negated());
      }
      if (willBeConfirmed) {
        await this.applyDelta(tx, nextAccountId, newDelta);
      }
      if (current.installmentGroupId && hasSharedChanges) {
        await tx.transaction.updateMany({
          where: {
            installmentGroupId: current.installmentGroupId,
            status: TransactionStatus.PENDING,
            id: { not: id },
            deletedAt: null,
            familyId: user.familyId,
          },
          data: sharedChanges,
        });
      }
      return tx.transaction.findFirstOrThrow({
        where: { id, familyId: user.familyId },
        include: TX_INCLUDE,
      });
    });
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    const current = await this.getById(user, id);
    const delta = this.balanceDelta(current.type, new Prisma.Decimal(Number(current.amount)));
    await this.prisma.$transaction(async (tx) => {
      // Mesma trava otimista do update: duas exclusões simultâneas (ou exclusão
      // concorrente com edição) não podem reverter o saldo duas vezes.
      const res = await tx.transaction.updateMany({
        where: { id, familyId: user.familyId, deletedAt: null, updatedAt: current.updatedAt },
        data: { deletedAt: new Date() },
      });
      if (res.count === 0) {
        throw new ConflictException(CONCURRENT_CHANGE_MESSAGE);
      }
      if (current.status === TransactionStatus.CONFIRMED) {
        await this.applyDelta(tx, current.accountId, delta.negated());
      }
    });
  }

  private async ensureAccount(user: AuthUser, accountId: string): Promise<void> {
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, familyId: user.familyId, deletedAt: null },
    });
    if (!account) {
      throw new NotFoundException('Conta não encontrada');
    }
  }

  private async ensureOptionalRefs(
    user: AuthUser,
    categoryId?: string | null,
    envelopeId?: string | null,
    incomeSourceId?: string | null,
    memberId?: string | null,
  ): Promise<void> {
    if (categoryId) {
      const category = await this.prisma.category.findFirst({
        where: { id: categoryId, familyId: user.familyId },
      });
      if (!category) {
        throw new NotFoundException('Categoria não encontrada');
      }
    }
    if (envelopeId) {
      const envelope = await this.prisma.envelope.findFirst({
        where: { id: envelopeId, familyId: user.familyId },
      });
      if (!envelope) {
        throw new NotFoundException('Envelope não encontrado');
      }
    }
    if (incomeSourceId) {
      const incomeSource = await this.prisma.incomeSource.findFirst({
        where: { id: incomeSourceId, familyId: user.familyId },
      });
      if (!incomeSource) {
        throw new NotFoundException('Fonte de renda não encontrada');
      }
    }
    if (memberId) {
      const member = await this.prisma.user.findFirst({
        where: { id: memberId, familyId: user.familyId },
      });
      if (!member) {
        throw new NotFoundException('Membro não encontrado');
      }
    }
  }

  /**
   * Divide `amount` em `count` parcelas iguais (2 casas decimais), colocando
   * qualquer resto de arredondamento na última parcela para que a soma seja
   * exatamente igual ao valor original.
   */
  private splitAmount(amount: number, count: number): string[] {
    const totalCents = Math.round(amount * 100);
    const baseCents = Math.floor(totalCents / count);
    const amounts: string[] = [];
    for (let i = 0; i < count; i++) {
      amounts.push((baseCents / 100).toFixed(2));
    }
    const remainderCents = totalCents - baseCents * count;
    const lastIndex = count - 1;
    amounts[lastIndex] = ((baseCents + remainderCents) / 100).toFixed(2);
    return amounts;
  }

  private balanceDelta(type: TransactionType, amount: Prisma.Decimal): Prisma.Decimal {
    if (type === TransactionType.INCOME) {
      return amount;
    }
    if (type === TransactionType.EXPENSE) {
      return amount.negated();
    }
    return new Prisma.Decimal(0);
  }

  private async applyDelta(
    tx: Prisma.TransactionClient,
    accountId: string,
    delta: Prisma.Decimal,
  ): Promise<void> {
    if (delta.isZero()) {
      return;
    }
    await tx.account.update({
      where: { id: accountId },
      data: { balance: { increment: delta } },
    });
  }
}
