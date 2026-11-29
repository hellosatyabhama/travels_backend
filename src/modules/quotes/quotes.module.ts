import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Quote, QuoteItem, QuoteFareComponent, QuoteStop } from './entities';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';

@Module({
  imports: [TypeOrmModule.forFeature([Quote, QuoteItem, QuoteFareComponent, QuoteStop])],
  exports: [TypeOrmModule],
  controllers: [QuotesController],
  providers: [QuotesService]
})
export class QuotesModule {}
