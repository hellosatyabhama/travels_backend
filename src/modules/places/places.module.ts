import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Place } from './entities';
import { PlacesController } from './places.controller';
import { PlacesService } from './places.service';

@Module({
  imports: [TypeOrmModule.forFeature([Place])],
  exports: [TypeOrmModule],
  controllers: [PlacesController],
  providers: [PlacesService]
})
export class PlacesModule {}
