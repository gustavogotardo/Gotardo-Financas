import { Type } from 'class-transformer';
import { IsDate, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const DEFAULT_TRANSACTIONS_LIMIT = 200;
export const MAX_TRANSACTIONS_LIMIT = 500;

/**
 * Filtros de GET /transactions. Sem `from`/`to`, devolve as mais recentes; a
 * resposta nunca passa de `limit` linhas (padrão 200, máximo 500). Quando há
 * mais, o cabeçalho X-Next-Cursor traz o `cursor` da página seguinte.
 */
export class ListTransactionsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  memberId?: string;

  /** Início do período, inclusivo (data/hora ISO). */
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  /** Fim do período, inclusivo (data/hora ISO). */
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  /** Valor do cabeçalho X-Next-Cursor da página anterior. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_TRANSACTIONS_LIMIT)
  limit?: number;
}
