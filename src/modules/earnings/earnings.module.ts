import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommissionRule, CommissionVersion, DriverEarning, FleetPartnerEarning, FinancialLedgerEntry } from './entities';
import { EarningsController } from './earnings.controller';
import { EarningsService } from './earnings.service';

@Module({
  imports: [TypeOrmModule.forFeature([CommissionRule, CommissionVersion, DriverEarning, FleetPartnerEarning, FinancialLedgerEntry])],
  exports: [TypeOrmModule],
  controllers: [EarningsController],
  providers: [EarningsService]
})
export class EarningsModule {}
