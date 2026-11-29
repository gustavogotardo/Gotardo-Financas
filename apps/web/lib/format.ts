const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

export function brl(value: string | number): string {
  return brlFormatter.format(Number(value));
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR');
}

/**
 * Valor digitado num campo de dinheiro: aceita vírgula decimal ("1500,75"),
 * como o teclado pt-BR manda. Vazio vale 0; texto que não é número dá NaN.
 */
export function parseDecimalInput(raw: string): number {
  return Number(raw.trim().replace(',', '.'));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * O dia (YYYY-MM-DD) de `date` no calendário local, não em UTC. O
 * `toISOString` da meia-noite local cai no dia anterior em fusos positivos, e
 * à noite já é o dia seguinte em fusos negativos (ex.: BRT/UTC-3).
 */
export function localISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Data de hoje no calendário local (YYYY-MM-DD). */
export function todayLocalISODate(): string {
  return localISODate(new Date());
}

export function monthRange(reference = new Date()): { from: string; to: string } {
  const year = reference.getFullYear();
  const month = reference.getMonth();
  const from = new Date(year, month, 1);
  const to = new Date(year, month + 1, 0);
  return { from: localISODate(from), to: localISODate(to) };
}

/** Range spanning `monthsBack` full calendar months ending in the current month. */
export function monthsRange(monthsBack: number): { from: string; to: string } {
  const now = new Date();
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const from = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1);
  return { from: localISODate(from), to: localISODate(to) };
}

const MONTH_ABBREVIATIONS = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
];

/** Formats a "YYYY-MM" month key as a short pt-BR label, e.g. "2026-01" -> "jan/26". */
export function monthShortLabel(month: string): string {
  const [year, monthNumber] = month.split('-');
  if (!year || !monthNumber) return month;
  const abbreviation = MONTH_ABBREVIATIONS[Number(monthNumber) - 1] ?? monthNumber;
  return `${abbreviation}/${year.slice(2)}`;
}

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  CHECKING: 'Conta corrente',
  SAVINGS: 'Poupança',
  INVESTMENT: 'Investimento',
  CASH: 'Dinheiro',
  CREDIT_CARD: 'Cartão de crédito',
};

export function accountTypeLabel(type: string): string {
  return ACCOUNT_TYPE_LABELS[type] ?? type;
}

const TRANSACTION_TYPE_LABELS: Record<string, string> = {
  INCOME: 'Receita',
  EXPENSE: 'Despesa',
  TRANSFER: 'Transferência',
};

export function transactionTypeLabel(type: string): string {
  return TRANSACTION_TYPE_LABELS[type] ?? type;
}

const STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pendente',
  CONFIRMED: 'Confirmada',
  REJECTED: 'Rejeitada',
  REVIEW: 'Revisão',
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  PIX: 'Pix',
  BOLETO: 'Boleto',
  CREDIT_CARD: 'Cartão de crédito',
  DEBIT_CARD: 'Cartão de débito',
  TRANSFER: 'Transferência',
  CASH: 'Dinheiro',
  OTHER: 'Outro',
};

export function paymentMethodLabel(method: string | null): string {
  if (!method) return 'Sem método';
  return PAYMENT_METHOD_LABELS[method] ?? method;
}

const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Proprietário',
  ADMIN: 'Administrador',
  MEMBER: 'Membro',
  VIEWER: 'Leitor',
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

const GOAL_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Ativa',
  PAUSED: 'Pausada',
  COMPLETED: 'Concluída',
  CANCELLED: 'Cancelada',
};

export function goalStatusLabel(status: string): string {
  return GOAL_STATUS_LABELS[status] ?? status;
}

const GOAL_STRATEGY_LABELS: Record<string, string> = {
  FIXED: 'Valor fixo',
  PERCENTAGE: 'Percentual da renda',
  PROPORTIONAL: 'Proporcional entre metas',
  OPPORTUNISTIC: 'Quando sobrar',
};

export function goalStrategyLabel(strategy: string): string {
  return GOAL_STRATEGY_LABELS[strategy] ?? strategy;
}

const DEBT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Ativa',
  PAID_OFF: 'Quitada',
  CANCELLED: 'Cancelada',
};

export function debtStatusLabel(status: string): string {
  return DEBT_STATUS_LABELS[status] ?? status;
}

const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  BUDGET_EXCEEDED: 'Orçamento estourado',
  ANOMALY_DETECTED: 'Despesa fora do padrão',
  GOAL_AT_RISK: 'Meta em risco',
  DUPLICATE_DETECTED: 'Possível duplicata',
  DOCUMENT_PENDING: 'Importação pendente',
  ACCOUNT_DUE: 'Fatura vencendo',
  RECURRING_GENERATED: 'Recorrência gerada',
  BALANCE_MISMATCH: 'Saldo divergente',
};

export function notificationTypeLabel(type: string): string {
  return NOTIFICATION_TYPE_LABELS[type] ?? type;
}

export function statusTone(status: string): string {
  switch (status) {
    case 'CONFIRMED':
      return 'success';
    case 'REJECTED':
      return 'danger';
    case 'PENDING':
      return 'warning';
    default:
      return 'info';
  }
}
