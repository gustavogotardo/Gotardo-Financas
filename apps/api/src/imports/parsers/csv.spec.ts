import { BadRequestException } from '@nestjs/common';
import { TransactionType } from '@gotardo/db';
import { decodeText, parseAmount, parseBrDate, parseCsv } from './csv';

// Extratos sintéticos, no leiaute que cada banco exporta. Nomes e valores inventados.
describe('parseCsv', () => {
  it('Nubank (conta): Data,Valor,Identificador,Descrição com ponto decimal', () => {
    const csv = [
      'Data,Valor,Identificador,Descrição',
      '01/11/2026,-42.50,6a1f-01,Compra no débito - Mercado Exemplo',
      '05/11/2026,3500.00,6a1f-02,Transferência recebida pelo Pix - EMPRESA FICTICIA LTDA',
      '07/11/2026,-1200.00,6a1f-03,Transferência enviada pelo Pix - Fulano de Tal',
    ].join('\n');
    expect(parseCsv(csv)).toEqual([
      {
        date: '2026-11-01',
        description: 'compra no débito - mercado exemplo',
        amount: '42.50',
        type: TransactionType.EXPENSE,
      },
      {
        date: '2026-11-05',
        description: 'transferência recebida pelo pix - empresa ficticia ltda',
        amount: '3500.00',
        type: TransactionType.INCOME,
      },
      {
        date: '2026-11-07',
        description: 'transferência enviada pelo pix - fulano de tal',
        amount: '1200.00',
        type: TransactionType.EXPENSE,
      },
    ]);
  });

  it('Itaú: ponto e vírgula, vírgula decimal, milhar com ponto e linha de saldo', () => {
    const csv = [
      'data;lançamento;valor',
      '03/11/2026;PIX TRANSF FULANO03/11;-150,00',
      '04/11/2026;SALARIO EMPRESA;"7.250,35"',
      '04/11/2026;SALDO DO DIA;',
      '10/11/2026;IOF;-0,38',
    ].join('\r\n');
    const rows = parseCsv(csv);
    expect(rows.map((r) => [r.date, r.amount, r.type])).toEqual([
      ['2026-11-03', '150.00', TransactionType.EXPENSE],
      ['2026-11-04', '7250.35', TransactionType.INCOME],
      ['2026-11-10', '0.38', TransactionType.EXPENSE],
    ]);
    expect(rows[1]?.description).toBe('salario empresa');
  });

  it('Inter: colunas separadas de crédito e débito (débito vira despesa)', () => {
    const csv = [
      'Extrato Conta Corrente',
      'Data Lançamento;Histórico;Crédito;Débito',
      '12/11/2026;Pix recebido;250,00;',
      '13/11/2026;Pagamento boleto;;89,90',
    ].join('\n');
    expect(parseCsv(csv).map((r) => [r.date, r.description, r.amount, r.type])).toEqual([
      ['2026-11-12', 'pix recebido', '250.00', TransactionType.INCOME],
      ['2026-11-13', 'pagamento boleto', '89.90', TransactionType.EXPENSE],
    ]);
  });

  it('cabeçalho sem coluna de valor reconhecida usa a última coluna preenchida', () => {
    const csv = 'Data,Memo,Quantia\n15/11/2026,Farmácia,-30.00\n';
    expect(parseCsv(csv)[0]).toMatchObject({ amount: '30.00', description: 'farmácia' });
  });

  it('só coluna de débito: o valor vem de lá e é despesa', () => {
    const csv = 'Data;Descrição;Débito\n15/11/2026;Luz;120,00\n';
    expect(parseCsv(csv)[0]).toMatchObject({ amount: '120.00', type: TransactionType.EXPENSE });
  });

  it('pula datas inválidas e valores zero; descrição vazia vira "Importação"', () => {
    const csv = 'Data,Descrição,Valor\nxx/11/2026,Lixo,-1\n01/11/2026,Zero,0,00\n02/11/2026,,-5\n';
    expect(parseCsv(csv)).toEqual([
      { date: '2026-11-02', description: 'Importação', amount: '5', type: TransactionType.EXPENSE },
    ]);
  });

  it('arquivo vazio ou sem transação é 400', () => {
    expect(() => parseCsv('\n\n')).toThrow(BadRequestException);
    expect(() => parseCsv('Data,Descrição,Valor\n')).toThrow('Nenhuma transação reconhecida');
  });
});

describe('helpers do CSV', () => {
  it('parseBrDate entende os formatos dos bancos', () => {
    expect(parseBrDate('1/2/2026')).toBe('2026-02-01');
    expect(parseBrDate('01-02-2026')).toBe('2026-02-01');
    expect(parseBrDate('01/02/26')).toBe('2026-02-01');
    expect(parseBrDate('01/02/99')).toBe('1999-02-01');
    expect(parseBrDate('2026-02-01')).toBe('2026-02-01');
    expect(parseBrDate('01/02/2026 14:35')).toBe('2026-02-01');
    expect(parseBrDate('ontem')).toBeNull();
  });

  it('parseAmount normaliza milhar e decimal', () => {
    expect(parseAmount('R$ 1.234,56')).toBe('1234.56');
    expect(parseAmount('-1,5')).toBe('-1.5');
    expect(parseAmount('1.234.567')).toBe('1234567');
    expect(parseAmount('12.5')).toBe('12.5');
    expect(parseAmount('R$')).toBe('0');
  });

  it('decodeText cai para latin1 quando o arquivo não é UTF-8', () => {
    expect(decodeText(Buffer.from('lançamento', 'utf8'))).toBe('lançamento');
    expect(decodeText(Buffer.from('lançamento', 'latin1'))).toBe('lançamento');
  });
});
