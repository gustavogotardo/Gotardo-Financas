import { Prisma, TransactionType } from '@gotardo/db';
import { balanceDelta, splitAmount } from './transaction-math';

describe('balanceDelta', () => {
  const amount = new Prisma.Decimal('123.45');

  it('receita soma, despesa subtrai, transferência não mexe', () => {
    expect(balanceDelta(TransactionType.INCOME, amount).toString()).toBe('123.45');
    expect(balanceDelta(TransactionType.EXPENSE, amount).toString()).toBe('-123.45');
    expect(balanceDelta(TransactionType.TRANSFER, amount).toString()).toBe('0');
  });

  it('mantém os centavos exatos (Decimal, não float)', () => {
    const sum = balanceDelta(TransactionType.INCOME, new Prisma.Decimal('0.1')).plus(
      balanceDelta(TransactionType.INCOME, new Prisma.Decimal('0.2')),
    );
    expect(sum.toString()).toBe('0.3');
  });
});

describe('splitAmount (parcelas)', () => {
  const total = (parts: string[]) =>
    parts.reduce((acc, p) => acc.plus(p), new Prisma.Decimal(0)).toFixed(2);

  it('divide igual quando fecha em centavos', () => {
    expect(splitAmount(300, 3)).toEqual(['100.00', '100.00', '100.00']);
  });

  it('põe o resto do arredondamento na última parcela', () => {
    expect(splitAmount(100, 3)).toEqual(['33.33', '33.33', '33.34']);
    expect(splitAmount(0.05, 2)).toEqual(['0.02', '0.03']);
  });

  it('a soma é sempre o valor original', () => {
    for (const [amount, count] of [
      [1234.56, 7],
      [0.01, 1],
      [999.99, 12],
      [10.1, 3],
      [19.9, 24],
    ] as const) {
      const parts = splitAmount(amount, count);
      expect(parts).toHaveLength(count);
      expect(total(parts)).toBe(amount.toFixed(2));
    }
  });

  it('valores com float impreciso (19.99 * 100) não perdem centavo', () => {
    expect(total(splitAmount(19.99, 2))).toBe('19.99');
    expect(splitAmount(1.15, 1)).toEqual(['1.15']);
  });
});
