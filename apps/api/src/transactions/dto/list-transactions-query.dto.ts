import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { IsIsoDay, IsNotBeforeDay } from '../../common/iso-day.validators';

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

  /** Primeiro dia do período (`AAAA-MM-DD`), inclusivo. */
  @IsOptional()
  @IsIsoDay()
  from?: string;

  /** Último dia do período (`AAAA-MM-DD`), inclusivo. */
  @IsOptional()
  @IsIsoDay()
  @IsNotBeforeDay('from')
  to?: string;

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
