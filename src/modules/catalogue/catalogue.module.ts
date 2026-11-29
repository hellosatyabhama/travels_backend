import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ServiceType } from './entities';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';

@Module({
  imports: [TypeOrmModule.forFeature([ServiceType])],
  exports: [TypeOrmModule],
  controllers: [CatalogueController],
  providers: [CatalogueService]
})
export class CatalogueModule {}
