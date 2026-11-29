import { join } from 'node:path';
import { TransactionType } from '@gotardo/db';
import { DEFAULT_PARSE_THREAD_ENTRY, parseInThread, timeoutMessage } from './parse-in-thread';

const fixture = (name: string) => join(__dirname, '..', 'e2e', 'fixtures', name);
const limits = { timeoutMs: 20_000, maxOldGenerationSizeMb: 64 };

describe('parseInThread', () => {
  it('lê na thread e devolve as linhas', async () => {
    const csv = Buffer.from('Data,Descrição,Valor\n01/11/2026,Padaria,-9.90\n');
    await expect(parseInThread(DEFAULT_PARSE_THREAD_ENTRY, 'csv', csv, limits)).resolves.toEqual([
      { date: '2026-11-01', description: 'padaria', amount: '9.90', type: TransactionType.EXPENSE },
    ]);
  });

  it('o erro do parser volta com a mensagem dele', async () => {
    await expect(
      parseInThread(DEFAULT_PARSE_THREAD_ENTRY, 'csv', Buffer.from('\n'), limits),
    ).rejects.toThrow('Arquivo CSV vazio');
  });

  it('a thread que passa do limite de memória falha a leitura, não o processo', async () => {
    await expect(
      parseInThread(fixture('oom-parse.thread.ts'), 'xlsx', Buffer.from('x'), {
        timeoutMs: 20_000,
        maxOldGenerationSizeMb: 32,
      }),
    ).rejects.toThrow('passou do limite de memória');
  });

  it('a leitura que não termina é encerrada no prazo', async () => {
    const started = Date.now();
    await expect(
      parseInThread(fixture('hanging-parse.thread.ts'), 'xlsx', Buffer.from('x'), {
        timeoutMs: 3_000,
        maxOldGenerationSizeMb: 64,
      }),
    ).rejects.toThrow(timeoutMessage(3_000));
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
