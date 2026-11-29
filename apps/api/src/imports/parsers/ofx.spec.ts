import { PaymentMethod, TransactionType } from '@gotardo/db';
import { parseOfx } from './ofx';

// OFX sintéticos. Bradesco exporta SGML (tags sem fechamento); outros bancos, XML.
const BRADESCO_SGML = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261104000000[-03:EST]
<TRNAMT>-35.90
<FITID>0001
<MEMO>PIX QRCODE EST DES: PADARIA EXEMPLO 04/11
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261105
<TRNAMT>1500,00
<FITID>0002
<MEMO>PIX RECEBIDO REM: FULANO DE TAL 05/11
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261106
<TRNAMT>-89.90
<FITID>0003
<MEMO>COMPRA CART ELO MERCADO FICTICIO
<STMTTRN>
<TRNTYPE>PAYMENT
<DTPOSTED>20261107
<TRNAMT>-210.00
<FITID>0004
<MEMO>PAGTO COBRANCA ENERGIA
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261108
<TRNAMT>-55.00
<FITID>0005
<MEMO>GASTO C CREDITO LOJA X
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const BB_XML = `<?xml version="1.0"?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>XFER</TRNTYPE><DTPOSTED>20261110120000</DTPOSTED><TRNAMT>-300.00</TRNAMT><FITID>bb-1</FITID><NAME>Transferencia</NAME><MEMO>Conta poupanca</MEMO></STMTTRN>
<STMTTRN><TRNTYPE>OTHER</TRNTYPE><DTPOSTED>20261111</DTPOSTED><TRNAMT>12.34</TRNAMT><FITID>bb-2</FITID><NAME>Rendimento</NAME></STMTTRN>
<STMTTRN><TRNTYPE>OTHER</TRNTYPE><DTPOSTED>20261112</DTPOSTED><TRNAMT>-1.00</TRNAMT><FITID>bb-3</FITID></STMTTRN>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261113</DTPOSTED><FITID>bb-sem-valor</FITID></STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe('parseOfx', () => {
  it('Bradesco SGML: contraparte do Pix, prefixos removidos e forma de pagamento', () => {
    expect(parseOfx(BRADESCO_SGML)).toEqual([
      {
        date: '2026-11-04',
        description: 'padaria exemplo',
        amount: '35.90',
        type: TransactionType.EXPENSE,
        externalId: '0001',
        paymentMethod: PaymentMethod.PIX,
      },
      {
        date: '2026-11-05',
        description: 'fulano de tal',
        amount: '1500.00',
        type: TransactionType.INCOME,
        externalId: '0002',
        paymentMethod: PaymentMethod.PIX,
      },
      {
        date: '2026-11-06',
        description: 'mercado ficticio',
        amount: '89.90',
        type: TransactionType.EXPENSE,
        externalId: '0003',
        paymentMethod: PaymentMethod.DEBIT_CARD,
      },
      {
        date: '2026-11-07',
        description: 'energia',
        amount: '210.00',
        type: TransactionType.EXPENSE,
        externalId: '0004',
        paymentMethod: PaymentMethod.BOLETO,
      },
      {
        date: '2026-11-08',
        description: 'loja x',
        amount: '55.00',
        type: TransactionType.EXPENSE,
        externalId: '0005',
        paymentMethod: PaymentMethod.CREDIT_CARD,
      },
    ]);
  });

  it('XML: tipo pelo TRNTYPE ou pelo sinal; NAME e MEMO juntos; sem valor é ignorado', () => {
    const rows = parseOfx(BB_XML);
    expect(rows.map((r) => [r.externalId, r.type, r.amount, r.description])).toEqual([
      ['bb-1', TransactionType.TRANSFER, '300.00', 'transferencia - conta poupanca'],
      ['bb-2', TransactionType.INCOME, '12.34', 'rendimento'],
      ['bb-3', TransactionType.EXPENSE, '1.00', 'Importação'],
    ]);
  });

  it('data ilegível ou ausente vira o dia de hoje em Brasília', () => {
    jest.useFakeTimers({ now: new Date('2026-11-30T02:00:00Z') });
    try {
      const rows = parseOfx(
        '<STMTTRN><TRNAMT>-1.00</TRNAMT><DTPOSTED>lixo</DTPOSTED></STMTTRN><STMTTRN><TRNAMT>2.00</TRNAMT></STMTTRN>',
      );
      expect(rows.map((r) => r.date)).toEqual(['2026-11-29', '2026-11-29']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('arquivo sem lançamentos devolve lista vazia', () => {
    expect(parseOfx('<OFX></OFX>')).toEqual([]);
  });
});
