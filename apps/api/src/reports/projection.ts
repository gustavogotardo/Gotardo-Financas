import { Prisma } from '@gotardo/db';
import { addMonthsUtc } from '../common/date-utils';

export type ProjectionScenario = 'CONSERVATIVE' | 'BASE' | 'OPTIMISTIC' | 'CUSTOM';

export type ProjectionMonth = {
  month: string;
  income: string;
  expense: string;
  savingsCapacity: string;
  balance: string;
};

export type ScenarioParams = {
  incomeMultiplier: Prisma.Decimal;
  expenseMultiplier: Prisma.Decimal;
  inflationDelta: Prisma.Decimal;
};

export type ScenarioOverrides = {
  incomeMultiplier?: number;
  expenseMultiplier?: number;
  inflationDelta?: number;
};

/** §9.2 tabela de cenários — CUSTOM usa os overrides da query (default 1/1/0). */
export function resolveScenario(
  scenario: ProjectionScenario,
  overrides: ScenarioOverrides = {},
): ScenarioParams {
  switch (scenario) {
    case 'CONSERVATIVE':
      return {
        incomeMultiplier: new Prisma.Decimal(0.95),
        expenseMultiplier: new Prisma.Decimal(1.05),
        inflationDelta: new Prisma.Decimal(0.0008),
      };
    case 'OPTIMISTIC':
      return {
        incomeMultiplier: new Prisma.Decimal(1.05),
        expenseMultiplier: new Prisma.Decimal(0.95),
        inflationDelta: new Prisma.Decimal(-0.0004),
      };
    case 'CUSTOM':
      return {
        incomeMultiplier: new Prisma.Decimal(overrides.incomeMultiplier ?? 1),
        expenseMultiplier: new Prisma.Decimal(overrides.expenseMultiplier ?? 1),
        inflationDelta: new Prisma.Decimal(overrides.inflationDelta ?? 0),
      };
    case 'BASE':
    default:
      return {
        incomeMultiplier: new Prisma.Decimal(1),
        expenseMultiplier: new Prisma.Decimal(1),
        inflationDelta: new Prisma.Decimal(0),
      };
  }
}

export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export type ProjectionInput = {
  months: number;
  avgIncome: Prisma.Decimal;
  avgExpense: Prisma.Decimal;
  startingBalance: Prisma.Decimal;
  /** Início do mês seguinte ao corrente (dia 1): o mês 1 da projeção. */
  windowEnd: Date;
  scenario: ScenarioParams;
  incomeGrowthRate: Prisma.Decimal;
  baseMonthlyInflation: Prisma.Decimal;
  goalMonthlyContribution: Prisma.Decimal;
  debtInstallmentTotal: Prisma.Decimal;
};

/**
 * Motor da projeção (§9): renda e despesa médias ajustadas pelo cenário,
 * crescendo pela taxa de renda e pela inflação mensal compostas a cada mês.
 *
 * Simplificação conhecida e deliberada (§9, escopo deste primeiro corte do
 * motor): `goalMonthlyContribution` e `debtInstallmentTotal` são aplicados
 * como constantes fixas em todos os meses projetados, mesmo que na prática um
 * objetivo possa ser concluído ou uma dívida quitada no meio da janela.
 */
export function projectMonths(input: ProjectionInput): ProjectionMonth[] {
  const monthlyInflation = input.baseMonthlyInflation.plus(input.scenario.inflationDelta);
  const growthFactorBase = new Prisma.Decimal(1).plus(input.incomeGrowthRate);
  const inflationFactorBase = new Prisma.Decimal(1).plus(monthlyInflation);

  let balance = input.startingBalance;
  const monthsOut: ProjectionMonth[] = [];
  for (let m = 1; m <= input.months; m++) {
    const income = input.avgIncome
      .times(input.scenario.incomeMultiplier)
      .times(growthFactorBase.pow(m));
    const expense = input.avgExpense
      .times(input.scenario.expenseMultiplier)
      .times(inflationFactorBase.pow(m));
    const savingsCapacity = income.minus(expense);
    balance = balance
      .minus(input.goalMonthlyContribution)
      .minus(input.debtInstallmentTotal)
      .plus(income)
      .minus(expense);
    monthsOut.push({
      month: monthKey(addMonthsUtc(input.windowEnd, m - 1)),
      income: income.toFixed(2),
      expense: expense.toFixed(2),
      savingsCapacity: savingsCapacity.toFixed(2),
      balance: balance.toFixed(2),
    });
  }
  return monthsOut;
}
