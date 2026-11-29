import { IsNumber, Max, Min } from 'class-validator';

export class AdjustBalanceDto {
  /** Saldo correto da conta. A diferença para o saldo atual vira um "Ajuste de saldo". */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-9_999_999_999.99)
  @Max(9_999_999_999.99)
  balance!: number;
}
