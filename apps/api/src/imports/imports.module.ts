import { Module } from '@nestjs/common';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { MlModule } from '../ml/ml.module';
import { DEFAULT_PARSE_THREAD_ENTRY, PARSE_THREAD_ENTRY } from './parse-in-thread';

@Module({
  imports: [MlModule],
  controllers: [ImportsController],
  providers: [
    ImportsService,
    { provide: PARSE_THREAD_ENTRY, useValue: DEFAULT_PARSE_THREAD_ENTRY },
  ],
  exports: [ImportsService],
})
export class ImportsModule {}
