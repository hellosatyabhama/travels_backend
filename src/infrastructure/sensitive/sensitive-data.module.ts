import { Global, Module } from '@nestjs/common';
import { SensitiveDataService } from './sensitive-data.service';
import { SensitiveMaintenanceService } from './sensitive-maintenance.service';

/** Global so fleet, driver and document services share one implementation. Exposes no controller: there is no encrypt/decrypt API. */
@Global()
@Module({ providers: [SensitiveDataService, SensitiveMaintenanceService], exports: [SensitiveDataService, SensitiveMaintenanceService] })
export class SensitiveDataModule {}
