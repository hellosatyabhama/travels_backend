import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookingCancellation, CancellationCharge } from './entities';
import { CancellationsController } from './cancellations.controller';
import { CancellationsService } from './cancellations.service';

@Module({
  imports: [TypeOrmModule.forFeature([BookingCancellation, CancellationCharge])],
  exports: [TypeOrmModule],
  controllers: [CancellationsController],
  providers: [CancellationsService]
})
export class CancellationsModule {}
