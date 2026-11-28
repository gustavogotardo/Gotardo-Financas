import { BadRequestException } from '@nestjs/common';

/**
 * Cursor de GET /transactions: a posição (data, id) da última linha da página,
 * em base64url. A listagem é ordenada por data e id decrescentes, e a página
 * seguinte pega o que vem depois dessa posição (keyset). Diferente de um cursor
 * por id do Prisma, continua valendo se a linha for excluída entre as páginas.
 * Não dá acesso a nada: a consulta continua filtrada pela família de quem pede.
 */
export type TransactionCursor = { date: Date; id: string };

export function encodeTransactionCursor(position: TransactionCursor): string {
  return Buffer.from(
    JSON.stringify({ d: position.date.toISOString(), i: position.id }),
    'utf8',
  ).toString('base64url');
}

export function decodeTransactionCursor(cursor: string): TransactionCursor {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (parsed && typeof parsed === 'object') {
      const { d, i } = parsed as { d?: unknown; i?: unknown };
      const date = typeof d === 'string' ? new Date(d) : null;
      if (date && !Number.isNaN(date.getTime()) && typeof i === 'string' && i.length > 0) {
        return { date, id: i };
      }
    }
  } catch {
    // cai no erro abaixo
  }
  throw new BadRequestException('Cursor inválido');
}
