import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TariffPlan, TariffVersion, TariffRule } from './entities';
import { TariffsController } from './tariffs.controller';
import { TariffsService } from './tariffs.service';

@Module({
  imports: [TypeOrmModule.forFeature([TariffPlan, TariffVersion, TariffRule])],
  exports: [TypeOrmModule],
  controllers: [TariffsController],
  providers: [TariffsService]
})
export class TariffsModule {}
