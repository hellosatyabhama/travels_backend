import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdministrativeNote } from './entities';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [TypeOrmModule.forFeature([AdministrativeNote])],
  exports: [TypeOrmModule],
  controllers: [AdminController],
  providers: [AdminService]
})
export class AdminModule {}
