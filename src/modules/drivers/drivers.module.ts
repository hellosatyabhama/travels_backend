import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DriverProfile, DriverStatusHistory, DriverVehicleAssignment } from './entities';
import { DriversController } from './drivers.controller';
import { DriversService } from './drivers.service';

@Module({
  imports: [TypeOrmModule.forFeature([DriverProfile, DriverStatusHistory, DriverVehicleAssignment])],
  exports: [TypeOrmModule],
  controllers: [DriversController],
  providers: [DriversService]
})
export class DriversModule {}
