import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule, PrismaService } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { ImportsModule } from '../imports/imports.module';
import { ImportsService } from '../imports/imports.service';

process.env.DATABASE_URL =
  'postgresql://gotardo_test:gotardo_test@localhost:5433/gotardo_test?schema=public';

// Revisão g2: no NestJS 11 os ganchos de encerramento rodam na ordem inversa
// da inicialização. O ImportsService (que fecha o Worker e a Queue do BullMQ)
// tem de encerrar antes do PrismaService, senão um job em andamento grava num
// cliente já desconectado.
describe('Ordem de encerramento (e2e)', () => {
  it('fecha o worker de importação antes de desconectar o Prisma', async () => {
    const order: string[] = [];
    const imports = jest.spyOn(ImportsService.prototype, 'onModuleDestroy');
    const prisma = jest.spyOn(PrismaService.prototype, 'onModuleDestroy');
    imports.mockImplementation(async () => {
      order.push('imports');
    });
    prisma.mockImplementation(async function (this: PrismaService) {
      order.push('prisma');
      await this.$disconnect();
    });

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        StorageModule,
        ImportsModule,
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    await app.close();

    imports.mockRestore();
    prisma.mockRestore();
    expect(order).toEqual(['imports', 'prisma']);
  });
});
