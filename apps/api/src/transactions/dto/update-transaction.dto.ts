import { Transform } from 'class-transformer';
import { toTransactionDate } from '../../common/calendar-date';
import {
  IsDate,
  IsEnum,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  MinLength,
  NotEquals,
} from 'class-validator';
import { PaymentMethod, TransactionSource, TransactionStatus, TransactionType } from '@gotardo/db';
import { ADJUSTMENT_SOURCE_MESSAGE } from './create-transaction.dto';

// Uma string vazia num campo de referência opcional/anulável (categoryId/
// envelopeId/incomeSourceId) é tratada como equivalente a `null` explícito
// (limpar a referência), não como um id de fato — sem isso, "" passa direto
// pela checagem de posse em ensureOptionalRefs (que trata string vazia como
// falsy e pula) e quebra no Prisma com FK constraint (500 não tratado).
const emptyStringToNull = ({ value }: { value: unknown }) => (value === '' ? null : value);

export class UpdateTransactionDto {
  @IsOptional()
  @IsString()
  accountId?: string;

  @IsOptional()
  @Transform(emptyStringToNull)
  @IsString()
  categoryId?: string | null;

  @IsOptional()
  @Transform(emptyStringToNull)
  @IsString()
  envelopeId?: string | null;

  @IsOptional()
  @Transform(emptyStringToNull)
  @IsString()
  incomeSourceId?: string | null;

  @IsOptional()
  @Transform(emptyStringToNull)
  @IsString()
  memberId?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount?: number;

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
  paymentMethod?: PaymentMethod | null;
}
