import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CustomerAddress } from './entities';
import { AddressesController } from './addresses.controller';
import { AddressesService } from './addresses.service';

@Module({
  imports: [TypeOrmModule.forFeature([CustomerAddress])],
  exports: [TypeOrmModule],
  controllers: [AddressesController],
  providers: [AddressesService]
})
export class AddressesModule {}
