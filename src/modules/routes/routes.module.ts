import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Route, RouteStop } from './entities';
import { RoutesController } from './routes.controller';
import { RoutesService } from './routes.service';

@Module({
  imports: [TypeOrmModule.forFeature([Route, RouteStop])],
  exports: [TypeOrmModule],
  controllers: [RoutesController],
  providers: [RoutesService]
})
export class RoutesModule {}
