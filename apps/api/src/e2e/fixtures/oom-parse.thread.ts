import { serveParse } from '../../imports/parse-in-thread';

// Thread de leitura que guarda memória até estourar o limite (resourceLimits).
serveParse(async () => {
  const hold: number[][] = [];
  for (;;) hold.push(new Array<number>(1_000_000).fill(1));
});
