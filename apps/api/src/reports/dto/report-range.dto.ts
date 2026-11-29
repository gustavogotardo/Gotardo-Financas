import { IsOptional } from 'class-validator';
import { IsIsoDay, IsNotBeforeDay } from '../../common/iso-day.validators';

/** Período de relatório: dias `AAAA-MM-DD`, os dois inclusivos (ver `dayRange`). */
export class ReportRangeDto {
  @IsOptional()
  @IsIsoDay()
  from?: string;

  @IsOptional()
  @IsIsoDay()
  @IsNotBeforeDay('from')
  to?: string;
}
