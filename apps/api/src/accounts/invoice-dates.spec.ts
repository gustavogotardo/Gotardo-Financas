import { invoiceDates } from './invoice-dates';

const iso = (d: Date) => d.toISOString();

describe('invoiceDates', () => {
  it('vencimento no mesmo mês quando dueDay > billingDay (fecha 3, vence 10)', () => {
    const r = invoiceDates(2026, 10, 3, 10);
    expect(iso(r.windowStart)).toBe('2026-10-04T00:00:00.000Z');
    expect(iso(r.closingDate)).toBe('2026-11-03T23:59:59.999Z');
    expect(iso(r.dueDate)).toBe('2026-11-10T00:00:00.000Z');
  });

  it('vencimento no mês seguinte quando dueDay < billingDay (fecha 25, vence 5)', () => {
    const r = invoiceDates(2026, 10, 25, 5);
    expect(iso(r.windowStart)).toBe('2026-10-26T00:00:00.000Z');
    expect(iso(r.closingDate)).toBe('2026-11-25T23:59:59.999Z');
    expect(iso(r.dueDate)).toBe('2026-12-05T00:00:00.000Z');
  });

  it('fecha e vence no mesmo dia: vence no mês seguinte', () => {
    expect(iso(invoiceDates(2026, 4, 10, 10).dueDate)).toBe('2026-06-10T00:00:00.000Z');
  });

  it('dezembro vira o ano no vencimento, janeiro volta o ano na janela', () => {
    expect(iso(invoiceDates(2026, 11, 20, 1).dueDate)).toBe('2027-01-01T00:00:00.000Z');
    expect(iso(invoiceDates(2027, 0, 20, 1).windowStart)).toBe('2026-12-21T00:00:00.000Z');
  });

  it('fevereiro com billingDay 28 (limite do DTO) não transborda', () => {
    const r = invoiceDates(2027, 1, 28, 5);
    expect(iso(r.closingDate)).toBe('2027-02-28T23:59:59.999Z');
    expect(iso(r.windowStart)).toBe('2027-01-29T00:00:00.000Z');
  });

  it('janelas de meses seguidos se encostam sem buraco nem sobreposição', () => {
    const a = invoiceDates(2026, 5, 15, 22);
    const b = invoiceDates(2026, 6, 15, 22);
    expect(b.windowStart.getTime() - a.closingDate.getTime()).toBe(1);
  });
});
