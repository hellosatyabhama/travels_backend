import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CustomerProfile, CustomerStatusHistory, CustomerPreference, AccountDeletionRequest } from './entities';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

@Module({
  imports: [TypeOrmModule.forFeature([CustomerProfile, CustomerStatusHistory, CustomerPreference, AccountDeletionRequest])],
  exports: [TypeOrmModule],
  controllers: [CustomersController],
  providers: [CustomersService]
})
export class CustomersModule {}
