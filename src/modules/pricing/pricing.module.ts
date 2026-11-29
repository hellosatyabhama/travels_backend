import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PricingComponent, TaxRate, SurchargeRule } from './entities';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';

@Module({
  imports: [TypeOrmModule.forFeature([PricingComponent, TaxRate, SurchargeRule])],
  exports: [TypeOrmModule],
  controllers: [PricingController],
  providers: [PricingService]
})
export class PricingModule {}
