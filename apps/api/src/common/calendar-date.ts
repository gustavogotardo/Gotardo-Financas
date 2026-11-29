/**
 * Regra única de datas de transação: a data é um dia de calendário, gravado
 * às 12:00 UTC (coluna `timestamp(3)` sem fuso). Com o meio-dia, cortar por
 * dia UTC ou pelo fuso de Brasília dá o mesmo resultado, e os filtros de
 * período comparam só dias (`dayRange`).
 */

/** Fuso usado para decidir "que dia é hoje" e o dia de um horário recebido. */
export const APP_TIMEZONE = 'America/Sao_Paulo';

export const ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const DAY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** `AAAA-MM-DD` válido no calendário (rejeita 2026-02-30, por exemplo). */
export function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DAY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** O dia de calendário (`AAAA-MM-DD`) de um instante no fuso `APP_TIMEZONE`. */
export function isoDayInAppTimezone(instant: Date): string {
  return DAY_FORMAT.format(instant);
}

/** 12:00 UTC de um dia `AAAA-MM-DD`. */
export function noonUtc(isoDay: string): Date {
  return new Date(`${isoDay}T12:00:00.000Z`);
}

/** A data de transação de "agora": 12:00 UTC do dia corrente em `APP_TIMEZONE`. */
export function todayAsTransactionDate(now: Date = new Date()): Date {
  return noonUtc(isoDayInAppTimezone(now));
}

/**
 * Normaliza uma data recebida da API para 12:00 UTC do dia informado:
 * `AAAA-MM-DD` é esse dia; data/hora completa vale pelo dia em `APP_TIMEZONE`
 * (23:30 de Brasília continua sendo aquele dia, não o seguinte em UTC).
 * Devolve o valor original quando não for uma data, para o `@IsDate` recusar.
 */
export function toTransactionDate(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return value;
  if (isIsoDay(value)) return noonUtc(value);
  if (typeof value !== 'string' && !(value instanceof Date)) return value;
  // O V8 aceita 2026-02-30 (vira 02/03): o dia do início da string tem de existir.
  if (typeof value === 'string' && !isIsoDay(value.slice(0, 10))) return value;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return value;
  return todayAsTransactionDate(instant);
}

/**
 * Filtro de período por dias inteiros: `from` e `to` (`AAAA-MM-DD`) inclusivos,
 * como `{ gte: from 00:00Z, lt: (to + 1 dia) 00:00Z }`.
 */
export function dayRange(from?: string, to?: string): { gte?: Date; lt?: Date } {
  const range: { gte?: Date; lt?: Date } = {};
  if (from) range.gte = new Date(`${from}T00:00:00.000Z`);
  if (to) {
    const end = new Date(`${to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    range.lt = end;
  }
  return range;
}
