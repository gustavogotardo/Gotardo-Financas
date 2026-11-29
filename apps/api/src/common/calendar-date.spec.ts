import {
  dayRange,
  isIsoDay,
  isoDayInAppTimezone,
  noonUtc,
  todayAsTransactionDate,
  toTransactionDate,
} from './calendar-date';

describe('calendar-date', () => {
  it('isIsoDay aceita só dias que existem', () => {
    expect(isIsoDay('2026-11-29')).toBe(true);
    expect(isIsoDay('2028-02-29')).toBe(true);
    expect(isIsoDay('2026-02-29')).toBe(false);
    expect(isIsoDay('2026-02-30')).toBe(false);
    expect(isIsoDay('2026-13-01')).toBe(false);
    expect(isIsoDay('29/11/2026')).toBe(false);
    expect(isIsoDay(20261129)).toBe(false);
    expect(isIsoDay(undefined)).toBe(false);
  });

  it('isoDayInAppTimezone usa o dia de Brasília', () => {
    // 02:30 UTC de 30/11 = 23:30 de 29/11 em Brasília.
    expect(isoDayInAppTimezone(new Date('2026-11-30T02:30:00Z'))).toBe('2026-11-29');
    expect(isoDayInAppTimezone(new Date('2026-11-30T03:30:00Z'))).toBe('2026-11-30');
  });

  it('noonUtc e todayAsTransactionDate gravam ao meio-dia UTC', () => {
    expect(noonUtc('2026-01-31').toISOString()).toBe('2026-01-31T12:00:00.000Z');
    expect(todayAsTransactionDate(new Date('2026-12-01T02:00:00Z')).toISOString()).toBe(
      '2026-11-30T12:00:00.000Z',
    );
  });

  describe('toTransactionDate', () => {
    const asIso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

    it('AAAA-MM-DD é aquele dia', () => {
      expect(asIso(toTransactionDate('2026-11-29'))).toBe('2026-11-29T12:00:00.000Z');
    });

    it('data/hora completa vale pelo dia em Brasília', () => {
      expect(asIso(toTransactionDate('2026-11-29T23:30:00-03:00'))).toBe(
        '2026-11-29T12:00:00.000Z',
      );
      expect(asIso(toTransactionDate('2026-11-30T00:30:00-03:00'))).toBe(
        '2026-11-30T12:00:00.000Z',
      );
      expect(asIso(toTransactionDate(new Date('2026-11-30T02:30:00Z')))).toBe(
        '2026-11-29T12:00:00.000Z',
      );
    });

    it('devolve o valor original quando não é data (o @IsDate recusa)', () => {
      expect(toTransactionDate('2026-02-30')).toBe('2026-02-30');
      expect(toTransactionDate('2026-02-30T10:00:00Z')).toBe('2026-02-30T10:00:00Z');
      expect(toTransactionDate('2026-11-29Tlixo')).toBe('2026-11-29Tlixo');
      expect(toTransactionDate('ontem')).toBe('ontem');
      expect(toTransactionDate(42)).toBe(42);
      expect(toTransactionDate('')).toBe('');
      expect(toTransactionDate(null)).toBeNull();
      expect(toTransactionDate(undefined)).toBeUndefined();
    });
  });

  it('dayRange: ambos inclusivos, fim exclusivo no dia seguinte', () => {
    const r = dayRange('2026-12-01', '2026-12-31');
    expect(r.gte?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(r.lt?.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(dayRange()).toEqual({});
    expect(dayRange(undefined, '2028-02-28').lt?.toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(dayRange('2026-01-01').lt).toBeUndefined();
  });
});
