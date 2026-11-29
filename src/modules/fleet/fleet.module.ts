import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FleetPartner, FleetPartnerUser, FleetPartnerAddress } from './entities';
import { FleetController } from './fleet.controller';
import { FleetService } from './fleet.service';

@Module({
  imports: [TypeOrmModule.forFeature([FleetPartner, FleetPartnerUser, FleetPartnerAddress])],
  exports: [TypeOrmModule],
  controllers: [FleetController],
  providers: [FleetService]
})
export class FleetModule {}
