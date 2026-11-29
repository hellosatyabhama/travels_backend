import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StoredFile, FileAccessRecord } from './entities';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';

@Module({
  imports: [TypeOrmModule.forFeature([StoredFile, FileAccessRecord])],
  exports: [TypeOrmModule],
  controllers: [UploadsController],
  providers: [UploadsService]
})
export class UploadsModule {}
