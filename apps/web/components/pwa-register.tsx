'use client';

import { useEffect } from 'react';

export default function PwaRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onLoad = () => {
      navigator.serviceWorker.register('/sw.js').catch((err: unknown) => {
        // SW é um aprimoramento progressivo: a falha não bloqueia a app, mas
        // fica visível no console (antes era engolida em silêncio).
        console.warn('Falha ao registrar o service worker.', err);
      });
    };
    // O efeito roda depois da hidratação, e o `load` costuma já ter disparado
    // nesse ponto: só esperar o evento fazia o registro nunca acontecer.
    if (document.readyState === 'complete') {
      onLoad();
      return;
    }
    window.addEventListener('load', onLoad);
    return () => window.removeEventListener('load', onLoad);
  }, []);
  return null;
}
