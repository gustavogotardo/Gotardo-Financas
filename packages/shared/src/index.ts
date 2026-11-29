export enum TransactionType {
  INCOME = 'INCOME',
  EXPENSE = 'EXPENSE',
  TRANSFER = 'TRANSFER',
}

export enum TransactionStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  REJECTED = 'REJECTED',
  REVIEW = 'REVIEW',
}

export enum TransactionSource {
  MANUAL = 'MANUAL',
  IMPORT = 'IMPORT',
  RECURRING = 'RECURRING',
  OCR = 'OCR',
  /** Saldo inicial e ajuste de saldo: mudam o saldo da conta, mas ficam fora dos relatórios. */
  ADJUSTMENT = 'ADJUSTMENT',
}

export enum AccountType {
  CHECKING = 'CHECKING',
  SAVINGS = 'SAVINGS',
  INVESTMENT = 'INVESTMENT',
  CASH = 'CASH',
  CREDIT_CARD = 'CREDIT_CARD',
}

export enum PaymentMethod {
  PIX = 'PIX',
  BOLETO = 'BOLETO',
  CREDIT_CARD = 'CREDIT_CARD',
  DEBIT_CARD = 'DEBIT_CARD',
  TRANSFER = 'TRANSFER',
  CASH = 'CASH',
  OTHER = 'OTHER',
}

export enum Currency {
  BRL = 'BRL',
}

export enum GoalStatus {
  ACTIVE = 'ACTIVE',
  PAUSED = 'PAUSED',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export enum GoalStrategy {
  FIXED = 'FIXED',
  PERCENTAGE = 'PERCENTAGE',
  PROPORTIONAL = 'PROPORTIONAL',
  OPPORTUNISTIC = 'OPPORTUNISTIC',
}

export enum AllocationSource {
  MANUAL = 'MANUAL',
  AUTO = 'AUTO',
}

export enum NotificationType {
  BUDGET_EXCEEDED = 'BUDGET_EXCEEDED',
  ANOMALY_DETECTED = 'ANOMALY_DETECTED',
  GOAL_AT_RISK = 'GOAL_AT_RISK',
  DUPLICATE_DETECTED = 'DUPLICATE_DETECTED',
  DOCUMENT_PENDING = 'DOCUMENT_PENDING',
  ACCOUNT_DUE = 'ACCOUNT_DUE',
  RECURRING_GENERATED = 'RECURRING_GENERATED',
  BALANCE_MISMATCH = 'BALANCE_MISMATCH',
}

export enum NotificationSeverity {
  INFO = 'INFO',
  WARNING = 'WARNING',
  CRITICAL = 'CRITICAL',
}

export enum DebtStatus {
  ACTIVE = 'ACTIVE',
  PAID_OFF = 'PAID_OFF',
  CANCELLED = 'CANCELLED',
}

export type ApiError = {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
};

export type ApiEnvelope<T> = {
  data: T;
  meta?: {
    requestId: string;
    timestamp: string;
  };
};

export type ApiErrorEnvelope = {
  error: ApiError;
  meta?: {
    requestId: string;
    timestamp: string;
  };
};

export enum ErrorCode {
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  NOT_FOUND = 'NOT_FOUND',
  CONFLICT = 'CONFLICT',
  RATE_LIMITED = 'RATE_LIMITED',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
}

export type NormalizedTransaction = {
  id?: string;
  externalId?: string;
  date: string;
  description: string;
  amount: string;
  type: TransactionType;
  accountId?: string;
  institution?: string;
  category?: string;
  subcategory?: string;
  paymentMethod?: string;
  sourceDocumentId?: string;
  status: TransactionStatus;
};
