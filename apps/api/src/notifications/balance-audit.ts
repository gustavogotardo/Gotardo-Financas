import { Prisma, type PrismaClient } from '@gotardo/db';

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
 * Consulta da conferência do saldo: `Account.balance` contra a soma das
 * transações confirmadas e não excluídas, pela regra de `balanceDelta` (INCOME
 * soma, EXPENSE subtrai, TRANSFER não conta; ajustes entram, porque também
 * movem o saldo). Usada pela conferência diária (`auditBalances`) e pela
 * invariante dos e2e. `familyIds` restringe às famílias dadas.
 */
export async function findBalanceMismatches(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  familyIds?: string[],
): Promise<BalanceMismatch[]> {
  if (familyIds && familyIds.length === 0) return [];
  const rows = await prisma.$queryRaw<BalanceMismatchRow[]>(Prisma.sql`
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
  return rows.map((row) => ({
    accountId: row.accountId,
    familyId: row.familyId,
    name: row.name,
    balance: row.balance.toString(),
    expected: row.expected.toString(),
  }));
}
