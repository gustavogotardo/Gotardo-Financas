import { Prisma } from '@gotardo/db';
import { monthKey, projectMonths, resolveScenario, type ProjectionInput } from './projection';

const D = (v: number | string) => new Prisma.Decimal(v);

const base = (overrides: Partial<ProjectionInput> = {}): ProjectionInput => ({
  months: 3,
  avgIncome: D(5000),
  avgExpense: D(3000),
  startingBalance: D(1000),
  windowEnd: new Date('2026-12-01T00:00:00Z'),
  scenario: resolveScenario('BASE'),
  incomeGrowthRate: D(0),
  baseMonthlyInflation: D(0),
  goalMonthlyContribution: D(0),
  debtInstallmentTotal: D(0),
  ...overrides,
});

describe('resolveScenario', () => {
  it('tabela §9.2', () => {
    const c = resolveScenario('CONSERVATIVE');
    expect([c.incomeMultiplier, c.expenseMultiplier, c.inflationDelta].map(String)).toEqual([
      '0.95',
      '1.05',
      '0.0008',
    ]);
    const o = resolveScenario('OPTIMISTIC');
    expect([o.incomeMultiplier, o.expenseMultiplier, o.inflationDelta].map(String)).toEqual([
      '1.05',
      '0.95',
      '-0.0004',
    ]);
    const b = resolveScenario('BASE');
    expect([b.incomeMultiplier, b.expenseMultiplier, b.inflationDelta].map(String)).toEqual([
      '1',
      '1',
      '0',
    ]);
  });

  it('CUSTOM usa os overrides, com default 1/1/0', () => {
    const c = resolveScenario('CUSTOM', { incomeMultiplier: 1.2, inflationDelta: 0.01 });
    expect([c.incomeMultiplier, c.expenseMultiplier, c.inflationDelta].map(String)).toEqual([
      '1.2',
      '1',
      '0.01',
    ]);
    const d = resolveScenario('CUSTOM');
    expect(d.expenseMultiplier.toString()).toBe('1');
  });

  it('cenário desconhecido cai no BASE', () => {
    expect(resolveScenario('X' as never).incomeMultiplier.toString()).toBe('1');
  });
});

describe('projectMonths', () => {
  it('BASE sem crescimento: saldo sobe a sobra a cada mês', () => {
    expect(projectMonths(base())).toEqual([
      {
        month: '2026-12',
        income: '5000.00',
        expense: '3000.00',
        savingsCapacity: '2000.00',
        balance: '3000.00',
      },
      {
        month: '2027-01',
        income: '5000.00',
        expense: '3000.00',
        savingsCapacity: '2000.00',
        balance: '5000.00',
      },
      {
        month: '2027-02',
        income: '5000.00',
        expense: '3000.00',
        savingsCapacity: '2000.00',
        balance: '7000.00',
      },
    ]);
  });

  it('crescimento e inflação compostos por mês', () => {
    const [m1, m2] = projectMonths(
      base({ months: 2, incomeGrowthRate: D(0.01), baseMonthlyInflation: D(0.005) }),
    );
    expect(m1?.income).toBe('5050.00');
    expect(m1?.expense).toBe('3015.00');
    expect(m2?.income).toBe('5100.50');
    expect(m2?.expense).toBe('3030.08');
  });

  it('o delta de inflação do cenário soma à inflação base', () => {
    const [m1] = projectMonths(
      base({ months: 1, scenario: resolveScenario('CONSERVATIVE'), baseMonthlyInflation: D(0) }),
    );
    // 5000 * 0.95 = 4750; 3000 * 1.05 * 1.0008 = 3152.52
    expect(m1?.income).toBe('4750.00');
    expect(m1?.expense).toBe('3152.52');
  });

  it('metas e parcelas de dívida saem do saldo todo mês', () => {
    const months = projectMonths(
      base({ goalMonthlyContribution: D(500), debtInstallmentTotal: D(700) }),
    );
    expect(months.map((m) => m.balance)).toEqual(['1800.00', '2600.00', '3400.00']);
  });

  it('zero meses → lista vazia; despesa maior que renda → saldo cai', () => {
    expect(projectMonths(base({ months: 0 }))).toEqual([]);
    const [m1] = projectMonths(base({ months: 1, avgExpense: D(6000) }));
    expect(m1?.savingsCapacity).toBe('-1000.00');
    expect(m1?.balance).toBe('0.00');
  });

  it('monthKey usa o mês UTC com dois dígitos', () => {
    expect(monthKey(new Date('2027-03-01T00:00:00Z'))).toBe('2027-03');
  });
});
