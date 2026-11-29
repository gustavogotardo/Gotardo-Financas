import { parseFile } from '../../imports/parsers/parse-file';
import { serveParse } from '../../imports/parse-in-thread';

// Thread de leitura dos e2e: o XLSX trava numa leitura síncrona que nunca
// termina; os outros formatos usam o parser de verdade.
serveParse((ext, buffer) => {
  if (ext === 'xlsx') {
    for (;;) {
      // laço síncrono sem fim: só o terminate() da thread o interrompe
    }
  }
  return parseFile(ext, buffer);
});
