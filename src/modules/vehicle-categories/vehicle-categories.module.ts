import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VehicleCategory, VehicleCategoryFeature } from './entities';
import { VehicleCategoriesController } from './vehicle-categories.controller';
import { VehicleCategoriesService } from './vehicle-categories.service';

@Module({
  imports: [TypeOrmModule.forFeature([VehicleCategory, VehicleCategoryFeature])],
  exports: [TypeOrmModule],
  controllers: [VehicleCategoriesController],
  providers: [VehicleCategoriesService]
})
export class VehicleCategoriesModule {}
