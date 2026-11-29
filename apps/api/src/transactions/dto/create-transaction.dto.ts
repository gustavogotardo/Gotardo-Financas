import { Transform } from 'class-transformer';
import { toTransactionDate } from '../../common/calendar-date';
import {
  IsDate,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotEquals,
} from 'class-validator';
import { PaymentMethod, TransactionSource, TransactionStatus, TransactionType } from '@gotardo/db';

/**
 * Saldo inicial e ajuste de saldo (source ADJUSTMENT) só nascem pelas rotas de
 * conta (`POST /accounts` com `openingBalance` e
 * `POST /accounts/:id/balance-adjustment`), que calculam o valor a partir do
 * saldo. Por `/transactions` uma despesa comum poderia sair dos relatórios.
 */
export const ADJUSTMENT_SOURCE_MESSAGE =
  'Ajustes de saldo só podem ser criados pelas rotas de conta (saldo inicial ou ajuste de saldo).';

// Uma string vazia num campo de referência opcional (categoryId/envelopeId/
// incomeSourceId) não deve ser tratada como "sem valor" e nem validada como
// um id — sem isso, "" passa direto pela checagem de posse (ensureOptionalRefs
// trata string vazia como falsy e pula) e quebra no Prisma com FK constraint
// (500 não tratado) em vez de simplesmente ser ignorada como "não informado".
const emptyStringToUndefined = ({ value }: { value: unknown }) =>
  value === '' ? undefined : value;

export class CreateTransactionDto {
  @IsString()
  accountId!: string;

  @IsOptional()
  @Transform(emptyStringToUndefined)
  @IsString()
  categoryId?: string;

  @IsOptional()
  @Transform(emptyStringToUndefined)
  @IsString()
  envelopeId?: string;

  @IsOptional()
  @Transform(emptyStringToUndefined)
  @IsString()
  incomeSourceId?: string;

  @IsOptional()
  @Transform(emptyStringToUndefined)
  @IsString()
  memberId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(300)
  description!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount!: number;

  /** Dia da transação: `AAAA-MM-DD`, ou data/hora (vale o dia em Brasília). Gravada às 12:00 UTC. */
  @IsOptional()
  @Transform(({ value }) => toTransactionDate(value))
  @IsDate()
  date?: Date;

  @IsOptional()
  @IsEnum(TransactionType)
  type?: TransactionType;

  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @IsOptional()
  @IsEnum(TransactionSource)
  @NotEquals(TransactionSource.ADJUSTMENT, { message: ADJUSTMENT_SOURCE_MESSAGE })
  source?: TransactionSource;

  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(60)
  installments?: number;
}
