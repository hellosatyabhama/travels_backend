import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LegalDocument, ConsentRecord } from './entities';
import { ConsentController } from './consent.controller';
import { ConsentService } from './consent.service';

@Module({
  imports: [TypeOrmModule.forFeature([LegalDocument, ConsentRecord])],
  exports: [TypeOrmModule],
  controllers: [ConsentController],
  providers: [ConsentService]
})
export class ConsentModule {}
