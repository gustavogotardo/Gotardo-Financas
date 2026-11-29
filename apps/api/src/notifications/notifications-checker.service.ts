import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  AccountType,
  DocumentStatus,
  NotificationSeverity,
  NotificationType,
  Prisma,
} from '@gotardo/db';
import { PrismaService } from '../prisma/prisma.module';
import { GoalsService } from '../goals/goals.service';
import { invoiceDates } from '../accounts/invoice-dates';
import { EnvelopesService } from '../envelopes/envelopes.service';
import { systemAuthUser } from '../common/auth-user';
import { isoDayInAppTimezone } from '../common/calendar-date';

type FamilyMember = { id: string; mutedNotificationTypes: NotificationType[] };

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/** Conta cujo saldo gravado não bate com a soma das transações confirmadas. */
export type BalanceMismatch = {
  accountId: string;
  familyId: string;
  name: string;
  balance: string;
  expected: string;
};

type BalanceMismatchRow = {
  accountId: string;
  familyId: string;
  name: string;
  balance: Prisma.Decimal;
  expected: Prisma.Decimal;
};

/**
 * Gera notificações periódicas (§2.15/§19 da especificação técnica):
 * BUDGET_EXCEEDED, GOAL_AT_RISK, ACCOUNT_DUE e DOCUMENT_PENDING a cada hora, e
 * BALANCE_MISMATCH na conferência diária do saldo (`auditBalances`). ANOMALY_DETECTED, DUPLICATE_DETECTED e RECURRING_GENERATED
 * ficam fora do escopo desta etapa (sem motor de execução de recorrências
 * ainda, e sem os checks de anomalia/duplicidade implementados).
 */
@Injectable()
export class NotificationsCheckerService {
  private readonly logger = new Logger(NotificationsCheckerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly goalsService: GoalsService,
    private readonly envelopesService: EnvelopesService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async handleCron(): Promise<void> {
    await this.runChecks();
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async handleBalanceAudit(): Promise<void> {
    await this.auditBalances();
  }

  /**
   * Conferência diária do saldo: compara `Account.balance` com a soma das
   * transações confirmadas e não excluídas pela mesma regra de `balanceDelta`
   * (INCOME soma, EXPENSE subtrai; ajustes entram, porque também movem o
   * saldo). Divergência vira log de aviso e notificação para os OWNERs da
   * família, uma por conta e por dia. Nunca corrige o saldo sozinha.
   * `familyIds` restringe a conferência (testes, reconferência manual).
   */
  async auditBalances(now: Date = new Date(), familyIds?: string[]): Promise<BalanceMismatch[]> {
    const rows = await this.prisma.$queryRaw<BalanceMismatchRow[]>(Prisma.sql`
      SELECT a.id AS "accountId", a."familyId", a.name, a.balance,
             COALESCE(SUM(CASE t.type WHEN 'INCOME' THEN t.amount
                                      WHEN 'EXPENSE' THEN -t.amount
                                      ELSE 0 END), 0) AS expected
      FROM "Account" a
      LEFT JOIN "Transaction" t
        ON t."accountId" = a.id AND t."deletedAt" IS NULL AND t.status = 'CONFIRMED'
      WHERE a."deletedAt" IS NULL
        ${familyIds ? Prisma.sql`AND a."familyId" IN (${Prisma.join(familyIds)})` : Prisma.empty}
      GROUP BY a.id
      HAVING a.balance <> COALESCE(SUM(CASE t.type WHEN 'INCOME' THEN t.amount
                                                   WHEN 'EXPENSE' THEN -t.amount
                                                   ELSE 0 END), 0)
      ORDER BY a."familyId", a.id
    `);
    const day = isoDayInAppTimezone(now);
    for (const row of rows) {
      this.logger.warn(
        `Saldo divergente na conta ${row.accountId} (família ${row.familyId}): ` +
          `gravado ${row.balance.toString()}, soma das transações ${row.expected.toString()}`,
      );
      const owners = await this.prisma.user.findMany({
        where: { familyId: row.familyId, role: 'OWNER' },
        select: { id: true, mutedNotificationTypes: true },
      });
      await this.createIfNotDuplicate(
        owners,
        row.familyId,
        NotificationType.BALANCE_MISMATCH,
        `BALANCE_MISMATCH:${row.accountId}:${day}`,
        'Saldo da conta não confere',
        `O saldo de "${row.name}" (${this.formatBrl(row.balance)}) não bate com a soma das ` +
          `transações confirmadas (${this.formatBrl(row.expected)}). Confira e ajuste o saldo ` +
          'se for o caso: nada foi corrigido automaticamente.',
        NotificationSeverity.WARNING,
        '/dashboard',
        {
          accountId: row.accountId,
          balance: row.balance.toString(),
          expected: row.expected.toString(),
        },
      );
    }
    return rows.map((row) => ({
      accountId: row.accountId,
      familyId: row.familyId,
      name: row.name,
      balance: row.balance.toString(),
      expected: row.expected.toString(),
    }));
  }

  /**
   * Ponto de entrada público (também chamado diretamente pelo cron acima) —
   * permite que testes disparem os checks de forma síncrona sem esperar um
   * tick real do cron.
   *
   * `now` é o relógio dos checks: períodos das chaves de deduplicação, "hoje"
   * do vencimento de fatura e o corte de 24h dos documentos. Os testes passam
   * uma data fixa para não depender do dia em que rodam. O risco das metas é
   * calculado pelo `GoalsService`, que usa o relógio real.
   */
  async runChecks(now: Date = new Date()): Promise<void> {
    const families = await this.prisma.family.findMany({ select: { id: true } });
    for (const family of families) {
      // Todo o corpo do loop — inclusive a busca de membros — fica dentro do
      // try/catch: uma falha transitória de banco ao buscar membros de uma
      // família não pode abortar `runChecks()` inteiro e impedir que as
      // famílias seguintes sejam checadas.
      try {
        const members = await this.prisma.user.findMany({
          where: { familyId: family.id },
          select: { id: true, mutedNotificationTypes: true },
        });
        if (members.length === 0) {
          continue;
        }
        await this.checkBudgetExceeded(family.id, members, now);
        await this.checkGoalAtRisk(family.id, members, now);
        await this.checkAccountDue(family.id, members, now);
        await this.checkDocumentPending(family.id, members, now);
      } catch (error) {
        // Uma falha ao checar uma família não deve interromper as demais.
        this.logger.error(`Falha ao rodar checks de notificação para família ${family.id}`, error);
      }
    }
  }

  private async checkBudgetExceeded(
    familyId: string,
    members: FamilyMember[],
    now: Date,
  ): Promise<void> {
    const period = this.monthPeriod(now);

    // Reaproveita `EnvelopesService.list` (mesmo cálculo all-time de
    // alocado/gasto que `withSummaries` usa) para que este check nunca
    // divirja do saldo "Alocado"/"Gasto"/"Saldo" que a página de Envelopes
    // exibe. Um recorte por mês corrente aqui faria o alerta parar de
    // disparar assim que o mês da alocação passasse, mesmo com o envelope
    // permanentemente estourado.
    const envelopes = await this.envelopesService.list(systemAuthUser(familyId));

    for (const envelope of envelopes) {
      if (!envelope.isActive) {
        continue;
      }
      const allocatedAmount = new Prisma.Decimal(envelope.allocated);
      const spentAmount = new Prisma.Decimal(envelope.spent);
      if (allocatedAmount.lessThanOrEqualTo(0) || !spentAmount.greaterThan(allocatedAmount)) {
        continue;
      }
      await this.createIfNotDuplicate(
        members,
        familyId,
        NotificationType.BUDGET_EXCEEDED,
        `${NotificationType.BUDGET_EXCEEDED}:${envelope.id}:${period}`,
        'Orçamento estourado',
        `O envelope "${envelope.name}" já gastou ${this.formatBrl(spentAmount)} de ${this.formatBrl(allocatedAmount)} alocados.`,
        NotificationSeverity.WARNING,
        '/dashboard',
        {
          envelopeId: envelope.id,
          allocated: allocatedAmount.toString(),
          spent: spentAmount.toString(),
        },
      );
    }
  }

  private async checkGoalAtRisk(
    familyId: string,
    members: FamilyMember[],
    now: Date,
  ): Promise<void> {
    const period = this.monthPeriod(now);
    // GoalsService só usa `familyId` do AuthUser aqui — os demais campos são
    // irrelevantes para uma listagem em nome do sistema (job periódico).
    const goals = await this.goalsService.list(systemAuthUser(familyId));

    for (const goal of goals) {
      if (!goal.isAtRisk) {
        continue;
      }
      await this.createIfNotDuplicate(
        members,
        familyId,
        NotificationType.GOAL_AT_RISK,
        `${NotificationType.GOAL_AT_RISK}:${goal.id}:${period}`,
        'Meta em risco',
        `A meta "${goal.name}" está em risco de não ser concluída no prazo.`,
        NotificationSeverity.WARNING,
        '/metas',
        { goalId: goal.id },
      );
    }
  }

  private async checkAccountDue(
    familyId: string,
    members: FamilyMember[],
    now: Date,
  ): Promise<void> {
    const accounts = await this.prisma.account.findMany({
      where: {
        familyId,
        type: AccountType.CREDIT_CARD,
        deletedAt: null,
        billingDay: { not: null },
        dueDay: { not: null },
      },
      select: { id: true, name: true, billingDay: true, dueDay: true },
    });
    if (accounts.length === 0) {
      return;
    }

    const today = this.startOfUtcDay(now);
    for (const account of accounts) {
      // O aviso vale para o vencimento que cai de 0 a 3 dias a partir de hoje,
      // mesmo que a fatura ainda não tenha fechado (fecha dia 8, vence dia 10:
      // o aviso sai no dia 7). Só as faturas que fecham no mês anterior, neste
      // ou no próximo podem vencer nessa janela; os vencimentos são mensais, então
      // no máximo uma delas cai nela. As datas vêm de invoiceDates, a mesma regra
      // de getInvoice, para nunca divergir do que "Ver fatura" mostra.
      const billingDay = account.billingDay as number;
      const dueDay = account.dueDay as number;
      const dueDate = [-1, 0, 1]
        .map(
          (offset) =>
            invoiceDates(today.getUTCFullYear(), today.getUTCMonth() + offset, billingDay, dueDay)
              .dueDate,
        )
        .find((date) => {
          const diffDays = Math.round((date.getTime() - today.getTime()) / ONE_DAY_MS);
          return diffDays >= 0 && diffDays <= 3;
        });
      if (!dueDate) {
        continue;
      }
      const period = this.dayPeriod(dueDate);
      await this.createIfNotDuplicate(
        members,
        familyId,
        NotificationType.ACCOUNT_DUE,
        `${NotificationType.ACCOUNT_DUE}:${account.id}:${period}`,
        'Fatura próxima do vencimento',
        `A fatura do cartão "${account.name}" vence em ${this.formatDateBr(dueDate)}.`,
        NotificationSeverity.INFO,
        '/dashboard',
        { accountId: account.id, dueDate: dueDate.toISOString() },
      );
    }
  }

  private async checkDocumentPending(
    familyId: string,
    members: FamilyMember[],
    now: Date,
  ): Promise<void> {
    const cutoff = new Date(now.getTime() - ONE_DAY_MS);
    const documents = await this.prisma.document.findMany({
      where: {
        familyId,
        status: DocumentStatus.PENDING,
        deletedAt: null,
        createdAt: { lte: cutoff },
      },
      select: { id: true, originalName: true },
    });

    for (const document of documents) {
      await this.createIfNotDuplicate(
        members,
        familyId,
        NotificationType.DOCUMENT_PENDING,
        `${NotificationType.DOCUMENT_PENDING}:${document.id}`,
        'Importação pendente',
        `A importação "${document.originalName}" está pendente há mais de 24 horas.`,
        NotificationSeverity.INFO,
        '/dashboard',
        { documentId: document.id },
      );
    }
  }

  /**
   * Cria uma notificação para cada membro da família que não silenciou o
   * `type`, uma vez por `dedupeKey` por usuário (a chave já embute o período
   * relevante — mensal ou diário — então a simples existência de um registro
   * com essa chave para o usuário basta como guarda de "já notificado").
   *
   * O `findFirst` abaixo é só um atalho para o caso comum (evita uma
   * tentativa de `create` desperdiçada quando já sabemos que existe). A
   * garantia real contra duplicatas é a constraint `@@unique([userId,
   * dedupeKey])` no schema: sob `runChecks()` concorrentes, duas checagens
   * podem passar pelo `findFirst` antes de qualquer uma criar o registro
   * (TOCTOU). Nesse caso o `create` perdedor falha com `P2002`, que tratamos
   * como "já existe, tudo certo" — não é um erro, é a duplicata concorrente
   * esperada sendo barrada pelo banco.
   */
  private async createIfNotDuplicate(
    members: FamilyMember[],
    familyId: string,
    type: NotificationType,
    dedupeKey: string,
    title: string,
    message: string,
    severity: NotificationSeverity,
    actionUrl?: string,
    metadata?: Prisma.InputJsonValue,
  ): Promise<void> {
    for (const member of members) {
      if (member.mutedNotificationTypes.includes(type)) {
        continue;
      }
      const exists = await this.prisma.notification.findFirst({
        where: { userId: member.id, dedupeKey },
        select: { id: true },
      });
      if (exists) {
        continue;
      }
      try {
        await this.prisma.notification.create({
          data: {
            familyId,
            userId: member.id,
            type,
            title,
            message,
            severity,
            actionUrl,
            metadata,
            dedupeKey,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          // Corrida concorrente: outra execução de runChecks() já criou essa
          // notificação entre nosso findFirst e este create. Comportamento
          // esperado, não um erro — segue para o próximo membro.
          continue;
        }
        throw error;
      }
    }
  }

  private monthPeriod(date: Date): string {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  private dayPeriod(date: Date): string {
    return `${this.monthPeriod(date)}-${String(date.getUTCDate()).padStart(2, '0')}`;
  }

  private startOfUtcDay(date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }

  private formatBrl(value: Prisma.Decimal): string {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
      value.toNumber(),
    );
  }

  private formatDateBr(date: Date): string {
    return `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${date.getUTCFullYear()}`;
  }
}
