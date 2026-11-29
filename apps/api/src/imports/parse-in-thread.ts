import { extname, join } from 'node:path';
import { parentPort, Worker, workerData } from 'node:worker_threads';
import type { ParsedTransaction } from './parsers/types';

/**
 * Leitura de extratos numa thread separada (`worker_threads`), com prazo e
 * limite de memória. Estourado o prazo, a thread é encerrada com `terminate()`,
 * o que interrompe até uma leitura síncrona presa num laço; o laço de eventos
 * do processo segue livre (requisições, renovação da trava do job no BullMQ).
 * Cada leitura usa uma thread nova, então uma leitura travada não afeta a
 * seguinte.
 */

/** Caminho do arquivo de entrada da thread (provider do ImportsModule; os e2e o trocam). */
export const PARSE_THREAD_ENTRY = Symbol('PARSE_THREAD_ENTRY');

/** `parse.thread.js` no dist (produção); `parse.thread.ts` quando roda do código-fonte (Jest). */
export const DEFAULT_PARSE_THREAD_ENTRY = join(__dirname, `parse.thread${extname(__filename)}`);

export const DEFAULT_PARSE_TIMEOUT_MS = 60_000;
export const DEFAULT_PARSE_MAX_OLD_GENERATION_MB = 256;

type ThreadInput = { ext: string; buffer: Uint8Array; entry?: string };
type ThreadOutput = { ok: true; rows: ParsedTransaction[] } | { ok: false; message: string };

/**
 * Do código-fonte (Jest, sem build), a thread não sabe carregar TypeScript.
 * Este bootstrap registra um `require` de `.ts` que só transpila (o
 * `typescript` já é dependência de dev) e carrega a entrada. Em produção a
 * entrada é o `.js` compilado e o bootstrap não é usado.
 */
const TS_BOOTSTRAP = `
const ts = require('typescript');
const fs = require('node:fs');
const { workerData } = require('node:worker_threads');
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  module._compile(outputText, filename);
};
require(workerData.entry);
`;

export function timeoutMessage(timeoutMs: number): string {
  return (
    `A leitura do arquivo passou de ${Math.max(1, Math.round(timeoutMs / 1000))} s e foi ` +
    'interrompida. Confira se é um extrato válido ou divida o arquivo.'
  );
}

export function parseInThread(
  entry: string,
  ext: string,
  buffer: Buffer,
  options: { timeoutMs: number; maxOldGenerationSizeMb: number },
): Promise<ParsedTransaction[]> {
  return new Promise((resolve, reject) => {
    const fromSource = entry.endsWith('.ts');
    const input: ThreadInput = { ext, buffer, ...(fromSource && { entry }) };
    const thread = new Worker(fromSource ? TS_BOOTSTRAP : entry, {
      eval: fromSource,
      workerData: input,
      resourceLimits: { maxOldGenerationSizeMb: options.maxOldGenerationSizeMb },
    });
    let settled = false;
    const finish = (error: Error | null, rows?: ParsedTransaction[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void thread.terminate();
      if (error) reject(error);
      else resolve(rows ?? []);
    };
    const timer = setTimeout(
      () => finish(new Error(timeoutMessage(options.timeoutMs))),
      options.timeoutMs,
    );
    thread.on('message', (out: ThreadOutput) =>
      out.ok ? finish(null, out.rows) : finish(new Error(out.message)),
    );
    thread.on('error', (error: Error & { code?: string }) =>
      finish(
        error.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? new Error(
              'A leitura do arquivo passou do limite de memória e foi interrompida. ' +
                'Divida o arquivo e importe as partes.',
            )
          : error,
      ),
    );
    thread.on('exit', (code) =>
      finish(new Error(`A leitura do arquivo terminou sem resultado (código ${code}).`)),
    );
  });
}

/** Lado da thread: lê o arquivo recebido em `workerData` e devolve as linhas ao processo. */
export function serveParse(parse: (ext: string, buffer: Buffer) => Promise<ParsedTransaction[]>) {
  const { ext, buffer } = workerData as ThreadInput;
  const send = (out: ThreadOutput) => parentPort?.postMessage(out);
  parse(ext, Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength)).then(
    (rows) => send({ ok: true, rows }),
    (error: unknown) =>
      send({ ok: false, message: error instanceof Error ? error.message : String(error) }),
  );
}
