import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Role, Permission, RolePermission, UserRole } from './entities';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Module({
  imports: [TypeOrmModule.forFeature([Role, Permission, RolePermission, UserRole])],
  exports: [TypeOrmModule],
  controllers: [RolesController],
  providers: [RolesService]
})
export class RolesModule {}
