import { Prisma, TransactionType } from '@gotardo/db';

/**
 * Efeito de uma transação confirmada no saldo da conta: INCOME soma, EXPENSE
 * subtrai, TRANSFER não mexe. Mesma regra da conferência do saldo
 * (notifications/balance-audit.ts).
 */
export function balanceDelta(type: TransactionType, amount: Prisma.Decimal): Prisma.Decimal {
  if (type === TransactionType.INCOME) {
    return amount;
  }
  if (type === TransactionType.EXPENSE) {
    return amount.negated();
  }
  return new Prisma.Decimal(0);
}

/**
 * Divide `amount` em `count` parcelas iguais (2 casas decimais), colocando
 * qualquer resto de arredondamento na última parcela para que a soma seja
 * exatamente igual ao valor original.
 */
export function splitAmount(amount: number, count: number): string[] {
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
