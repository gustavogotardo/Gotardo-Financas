import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { StorageModule } from './storage/storage.module';
import { ImportsModule } from './imports/imports.module';

/**
 * Módulo do processo `import-worker` (worker.ts): só o necessário para ler os
 * arquivos da fila e gravar as transações. Sem HTTP, guardas nem crons.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    PrismaModule,
    StorageModule,
    ImportsModule,
  ],
})
export class WorkerModule {}
