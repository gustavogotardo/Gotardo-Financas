import { parseFile } from './parsers/parse-file';
import { serveParse } from './parse-in-thread';

// Entrada da thread de leitura de extratos (worker_threads). Ver parse-in-thread.ts.
serveParse(parseFile);
