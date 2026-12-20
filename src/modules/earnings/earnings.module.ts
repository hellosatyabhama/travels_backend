// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommissionRule, CommissionVersion, DriverEarning, FinancialJournal, FinancialLedgerEntry, FleetPartnerEarning } from './entities';
import { AdminEarningsController, DriverEarningsController, PartnerEarningsController } from './earnings.controller';
import { EarningsService } from './earnings.service';

@Module({
  imports: [TypeOrmModule.forFeature([CommissionRule, CommissionVersion, DriverEarning, FleetPartnerEarning, FinancialLedgerEntry, FinancialJournal])],
  exports: [TypeOrmModule, EarningsService],
  controllers: [DriverEarningsController, PartnerEarningsController, AdminEarningsController],
  providers: [EarningsService],
})
export class EarningsModule {}
