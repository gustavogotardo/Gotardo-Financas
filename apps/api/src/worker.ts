import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ImportsService } from './imports/imports.service';
import { WorkerModule } from './worker.module';

/**
 * Entrypoint do worker de importação (serviço `import-worker` do
 * compose.prod.yaml, mesma imagem da API com `node dist/worker.js`). A API roda
 * com `IMPORT_WORKER=external` e só enfileira; a leitura dos arquivos fica
 * neste processo, com limite de memória próprio.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  app.get(ImportsService).startWorker();
  Logger.log('Worker de importação no ar', 'Bootstrap');
}

void bootstrap().catch((error: unknown) => {
  Logger.error(error instanceof Error ? error.message : String(error), 'Bootstrap');
  process.exit(1);
});
