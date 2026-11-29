/**
 * Nome do cache onde o service worker (public/sw.js) guarda respostas da API.
 * Precisa bater com `API_CACHE` em public/sw.js.
 */
export const API_CACHE = 'gotardo-api-v2';

/**
 * Apaga do aparelho as respostas da API guardadas pelo service worker, para que
 * os dados financeiros não fiquem disponíveis depois do logout. O cache do shell
 * (páginas sem dados) é mantido, então o app continua abrindo offline.
 */
export async function clearApiCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(API_CACHE);
  } catch (err) {
    console.warn('Não foi possível limpar o cache da API do service worker.', err);
  }
}
