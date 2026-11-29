import { BadRequestException } from '@nestjs/common';
import { TransactionType } from '@gotardo/db';
import ExcelJS from 'exceljs';
import { parseXlsx } from './xlsx';

async function workbook(rows: ExcelJS.CellValue[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Extrato');
  for (const row of rows) ws.addRow(row);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Planilhas sintéticas, no leiaute de exportação dos bancos. Valores inventados.
describe('parseXlsx', () => {
  it('Santander: título, cabeçalho, datas nativas e valores numéricos', async () => {
    const buf = await workbook([
      ['Extrato de conta corrente'],
      ['Data', 'Histórico', 'Valor (R$)', 'Saldo (R$)'],
      [new Date(Date.UTC(2026, 10, 3)), 'PIX ENVIADO Fulano', -150, 850],
      [
        new Date(Date.UTC(2026, 10, 4)),
        { richText: [{ text: 'SALARIO ' }, { text: 'EMPRESA' }] },
        4200.5,
        5050.5,
      ],
      [new Date(Date.UTC(2026, 10, 5)), 'SALDO ANTERIOR', null, 5050.5],
    ]);
    expect(await parseXlsx(buf)).toEqual([
      {
        date: '2026-11-03',
        description: 'pix enviado fulano',
        amount: '150.00',
        type: TransactionType.EXPENSE,
      },
      {
        date: '2026-11-04',
        description: 'salario empresa',
        amount: '4200.50',
        type: TransactionType.INCOME,
      },
    ]);
  });

  it('datas em texto, valores em texto com vírgula, fórmulas e hiperlinks', async () => {
    const buf = await workbook([
      ['Data', 'Descrição', 'Valor'],
      ['10/11/2026', { text: 'Loja online', hyperlink: 'https://exemplo.invalid' }, '-1.234,56'],
      ['11/11/2026', 'Estorno', { formula: '10+5', result: 15 }],
      ['12/11/2026', 'Erro', { formula: '1/0', result: { error: '#DIV/0!' } }],
      ['13/11/2026', true, '-2,00'],
      [46000, 'Serial sem formato de data', -1],
      ['14/11/2026', 'Zero', 0],
    ]);
    expect((await parseXlsx(buf)).map((r) => [r.date, r.description, r.amount, r.type])).toEqual([
      ['2026-11-10', 'loja online', '1234.56', TransactionType.EXPENSE],
      ['2026-11-11', 'estorno', '15.00', TransactionType.INCOME],
      ['2026-11-13', 'true', '2.00', TransactionType.EXPENSE],
    ]);
  });

  it('colunas de crédito e débito', async () => {
    const buf = await workbook([
      ['Data', 'Descrição', 'Crédito', 'Débito'],
      ['01/11/2026', 'Pix recebido', 100, null],
      ['02/11/2026', 'Mercado', null, 45.9],
      ['03/11/2026', 'Vazio', '  ', ''],
    ]);
    expect((await parseXlsx(buf)).map((r) => [r.amount, r.type])).toEqual([
      ['100.00', TransactionType.INCOME],
      ['45.90', TransactionType.EXPENSE],
    ]);
  });

  it('cabeçalho só com débito ou sem coluna de valor', async () => {
    const soDebito = await workbook([
      ['Data', 'Memo', 'Débito'],
      ['01/11/2026', 'Luz', 120],
    ]);
    expect((await parseXlsx(soDebito))[0]).toMatchObject({ type: TransactionType.EXPENSE });
    const quantia = await workbook([
      ['Data', 'Memo', 'Quantia'],
      ['01/11/2026', 'Bônus', 300],
    ]);
    expect((await parseXlsx(quantia))[0]).toMatchObject({ amount: '300.00' });
  });

  it('células de erro, sem data e valor que não é número nem texto são puladas', async () => {
    const buf = await workbook([
      ['Data', 'Descrição', 'Valor'],
      [{ error: '#N/A' } as ExcelJS.CellValue, 'Sem data', -10],
      [null, 'Data vazia', -10],
      ['01/11/2026', 'Valor em data', new Date(Date.UTC(2026, 10, 1))],
      ['02/11/2026', { error: '#REF!' } as ExcelJS.CellValue, -3],
    ]);
    expect(await parseXlsx(buf)).toEqual([
      {
        date: '2026-11-02',
        description: 'Importação',
        amount: '3.00',
        type: TransactionType.EXPENSE,
      },
    ]);
  });

  it('arquivo corrompido, vazio ou sem transação é 400', async () => {
    await expect(parseXlsx(Buffer.from('não é xlsx'))).rejects.toThrow('inválido ou corrompido');
    await expect(parseXlsx(await workbook([]))).rejects.toThrow(BadRequestException);
    const vazio = new ExcelJS.Workbook();
    await expect(parseXlsx(Buffer.from(await vazio.xlsx.writeBuffer()))).rejects.toThrow('vazio');
    await expect(parseXlsx(await workbook([['Data', 'Descrição', 'Valor']]))).rejects.toThrow(
      'Nenhuma transação',
    );
  });
});
