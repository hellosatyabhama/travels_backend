import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SystemSetting, SettingVersion } from './entities';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [TypeOrmModule.forFeature([SystemSetting, SettingVersion])],
  exports: [TypeOrmModule],
  controllers: [SettingsController],
  providers: [SettingsService]
})
export class SettingsModule {}
