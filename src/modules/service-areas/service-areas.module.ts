import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Country, State, City, ServiceArea } from './entities';
import { ServiceAreasController } from './service-areas.controller';
import { ServiceAreasService } from './service-areas.service';

@Module({
  imports: [TypeOrmModule.forFeature([Country, State, City, ServiceArea])],
  exports: [TypeOrmModule],
  controllers: [ServiceAreasController],
  providers: [ServiceAreasService]
})
export class ServiceAreasModule {}
