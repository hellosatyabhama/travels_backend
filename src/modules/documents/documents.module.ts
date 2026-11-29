import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DocumentType, VehicleDocument, FleetPartnerDocument, DriverDocument, DocumentVerification } from './entities';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [TypeOrmModule.forFeature([DocumentType, VehicleDocument, FleetPartnerDocument, DriverDocument, DocumentVerification])],
  exports: [TypeOrmModule],
  controllers: [DocumentsController],
  providers: [DocumentsService]
})
export class DocumentsModule {}
