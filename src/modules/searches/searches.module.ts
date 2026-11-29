import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SearchSession, SearchRequest, SearchRequestStop } from './entities';
import { SearchesController } from './searches.controller';
import { SearchesService } from './searches.service';

@Module({
  imports: [TypeOrmModule.forFeature([SearchSession, SearchRequest, SearchRequestStop])],
  exports: [TypeOrmModule],
  controllers: [SearchesController],
  providers: [SearchesService]
})
export class SearchesModule {}
