import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DispatchRequest, DispatchAttempt } from './entities';
import { DispatchController } from './dispatch.controller';
import { DispatchService } from './dispatch.service';

@Module({
  imports: [TypeOrmModule.forFeature([DispatchRequest, DispatchAttempt])],
  exports: [TypeOrmModule],
  controllers: [DispatchController],
  providers: [DispatchService]
})
export class DispatchModule {}
