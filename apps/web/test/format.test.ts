import { afterEach, describe, expect, it } from 'vitest';
import { localISODate, monthRange, monthsRange, parseDecimalInput } from '@/lib/format';

// O Node relê process.env.TZ a cada mudança: cada caso roda num fuso.
const originalTz = process.env.TZ;
afterEach(() => {
  process.env.TZ = originalTz;
});

describe('monthRange com componentes locais', () => {
  it('fuso positivo (Tóquio, UTC+9): o 1º do mês não cai no dia anterior', () => {
    process.env.TZ = 'Asia/Tokyo';
    // 01/12 00:30 em Tóquio = 30/11 15:30 UTC.
    const reference = new Date(2026, 11, 1, 0, 30);
    expect(reference.toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(monthRange(reference)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('fuso negativo (Brasília, UTC-3): a noite do último dia continua no mês', () => {
    process.env.TZ = 'America/Sao_Paulo';
    // 30/11 22:00 em Brasília = 01/12 01:00 UTC.
    const reference = new Date(2026, 10, 30, 22, 0);
    expect(reference.toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(monthRange(reference)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  it('fevereiro de ano bissexto e virada de ano', () => {
    process.env.TZ = 'America/Sao_Paulo';
    expect(monthRange(new Date(2028, 1, 10))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRange(new Date(2026, 11, 31, 23, 59))).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });

  it('monthsRange e localISODate usam o calendário local', () => {
    process.env.TZ = 'Asia/Tokyo';
    expect(localISODate(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01');
    const { from, to } = monthsRange(3);
    expect(from.endsWith('-01')).toBe(true);
    expect(to >= from).toBe(true);
  });
});

describe('parseDecimalInput (vírgula decimal)', () => {
  it('aceita vírgula e ponto, com sinal e espaços', () => {
    expect(parseDecimalInput('1500,75')).toBe(1500.75);
    expect(parseDecimalInput('-0,5')).toBe(-0.5);
    expect(parseDecimalInput(' 42.10 ')).toBe(42.1);
  });

  it('vazio vale 0; texto inválido é NaN', () => {
    expect(parseDecimalInput('')).toBe(0);
    expect(parseDecimalInput('abc')).toBeNaN();
  });
});
