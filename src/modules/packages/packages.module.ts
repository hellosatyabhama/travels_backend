import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TravelPackage, PackageRoute, PackageInclusion, PackageExclusion } from './entities';
import { PackagesController } from './packages.controller';
import { PackagesService } from './packages.service';

@Module({
  imports: [TypeOrmModule.forFeature([TravelPackage, PackageRoute, PackageInclusion, PackageExclusion])],
  exports: [TypeOrmModule],
  controllers: [PackagesController],
  providers: [PackagesService]
})
export class PackagesModule {}
