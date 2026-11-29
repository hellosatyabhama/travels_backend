import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryPool, InventoryHold, InventoryReservation } from './entities';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

@Module({
  imports: [TypeOrmModule.forFeature([InventoryPool, InventoryHold, InventoryReservation])],
  exports: [TypeOrmModule],
  controllers: [InventoryController],
  providers: [InventoryService]
})
export class InventoryModule {}
