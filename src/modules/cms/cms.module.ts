import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CmsPage, CmsPageVersion } from './entities';
import { CmsController } from './cms.controller';
import { CmsService } from './cms.service';

@Module({
  imports: [TypeOrmModule.forFeature([CmsPage, CmsPageVersion])],
  exports: [TypeOrmModule],
  controllers: [CmsController],
  providers: [CmsService]
})
export class CmsModule {}
