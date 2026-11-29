import type { PrismaService } from '../../prisma/prisma.module';
import { findBalanceMismatches } from '../../notifications/balance-audit';

/**
 * Invariante do saldo (revisão #d1): ao fim de uma suíte que mexe em
 * transações, o saldo de cada conta das famílias criadas é igual à soma das
 * suas transações confirmadas. É a mesma consulta da conferência diária.
 */
export async function expectBalancesConsistent(
  prisma: PrismaService,
  familyIds: string[],
): Promise<void> {
  expect(await findBalanceMismatches(prisma, familyIds)).toEqual([]);
}
