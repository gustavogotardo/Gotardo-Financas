/**
 * Datas da fatura de cartão de crédito que fecha no mês `monthIndex0` (0–11) de
 * `year`. Fonte única da regra para `AccountsService.getInvoice` e para o aviso
 * de vencimento (`NotificationsCheckerService`).
 *
 * - Janela de compras: do dia seguinte ao `billingDay` do mês anterior (00:00)
 *   até o `billingDay` deste mês (23:59:59.999), inclusive.
 * - Vencimento: o primeiro `dueDay` depois do fechamento (regra dos cartões
 *   brasileiros). Com `dueDay > billingDay` cai no mesmo mês do fechamento
 *   (fecha dia 3, vence dia 10); senão, no mês seguinte (fecha dia 25, vence
 *   dia 5; fecha e vence dia 10, vence dia 10 do mês seguinte).
 *
 * `billingDay` e `dueDay` vão de 1 a 28 (DTO), então nenhuma data transborda
 * para o mês seguinte. Meses fora de 0–11 viram o ano certo pelo `Date.UTC`.
 */
export function invoiceDates(
  year: number,
  monthIndex0: number,
  billingDay: number,
  dueDay: number,
): { windowStart: Date; closingDate: Date; dueDate: Date } {
  const dueMonthIndex0 = dueDay > billingDay ? monthIndex0 : monthIndex0 + 1;
  return {
    windowStart: new Date(Date.UTC(year, monthIndex0 - 1, billingDay + 1, 0, 0, 0, 0)),
    closingDate: new Date(Date.UTC(year, monthIndex0, billingDay, 23, 59, 59, 999)),
    dueDate: new Date(Date.UTC(year, dueMonthIndex0, dueDay, 0, 0, 0, 0)),
  };
}
