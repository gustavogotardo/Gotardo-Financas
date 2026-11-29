import { decodeText, parseCsv } from './csv';
import { parseOfx } from './ofx';
import { parseItauPdf } from './pdf-itau';
import { parseXlsx } from './xlsx';
import type { ParsedTransaction } from './types';

/** Escolhe o parser pela extensão. Roda dentro da thread de leitura (parse.thread.ts). */
export async function parseFile(ext: string, buffer: Buffer): Promise<ParsedTransaction[]> {
  if (ext === 'csv') return parseCsv(decodeText(buffer));
  if (ext === 'xlsx') return parseXlsx(buffer);
  // Só o extrato do Itaú por enquanto — ver parsers/pdf-itau.ts.
  if (ext === 'pdf') return parseItauPdf(buffer);
  return parseOfx(decodeText(buffer));
}
