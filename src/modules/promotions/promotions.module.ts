import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Promotion, PromotionRule, PromotionRedemption } from './entities';
import { PromotionsController } from './promotions.controller';
import { PromotionsService } from './promotions.service';

@Module({
  imports: [TypeOrmModule.forFeature([Promotion, PromotionRule, PromotionRedemption])],
  exports: [TypeOrmModule],
  controllers: [PromotionsController],
  providers: [PromotionsService]
})
export class PromotionsModule {}
