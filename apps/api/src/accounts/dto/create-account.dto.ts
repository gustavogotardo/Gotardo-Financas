import {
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
} from 'class-validator';
import { AccountType, Currency } from '@gotardo/db';

export class CreateAccountDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsEnum(AccountType)
  type?: AccountType;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  institution?: string;

  @IsOptional()
  @IsEnum(Currency)
  currency?: Currency;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9_999_999_999.99)
  creditLimit?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  billingDay?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  dueDay?: number;

  /**
   * Saldo que a conta já tinha antes de entrar no app. Vira uma transação
   * "Saldo inicial" com source ADJUSTMENT, criada junto com a conta. Pode ser
   * negativo (ex.: fatura de cartão em aberto).
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-9_999_999_999.99)
  @Max(9_999_999_999.99)
  openingBalance?: number;
}
