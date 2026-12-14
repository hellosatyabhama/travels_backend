// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FleetModule } from '../fleet/fleet.module';
import { DocumentType, VehicleDocument, FleetPartnerDocument, DriverDocument, DocumentVerification, VehicleDocumentPolicy } from './entities';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { DocumentConfig } from './document.config';
import { AdminPartnerDocumentsController } from './admin/admin-partner-documents.controller';
import { AdminVehicleDocumentsController } from './admin/admin-vehicle-documents.controller';
import { AdminDocumentQueueController } from './admin/admin-document-queue.controller';
import { AdminDocumentQueueService } from './admin/admin-document-queue.service';
import { DocumentScannerController } from './admin/document-scanner.controller';
import { DocumentEngineService } from './engine/document-engine.service';
import { DocumentExpiryService } from './engine/document-expiry.service';
import { DocumentOrphanService } from './engine/document-orphan.service';
import { DocumentScanService } from './scanning/document-scan.service';
import { scannerProvider } from './scanning/scanner.factory';
import { DocumentFileValidator } from './security/document-file.validator';

@Module({
  imports: [
    TypeOrmModule.forFeature([DocumentType, VehicleDocument, FleetPartnerDocument, DriverDocument, DocumentVerification, VehicleDocumentPolicy]),
    FleetModule, // OutboxModule and StorageModule are @Global
  ],
  exports: [TypeOrmModule, DocumentEngineService, DocumentExpiryService, DocumentScanService, DocumentConfig],
  controllers: [DocumentsController, AdminPartnerDocumentsController, AdminVehicleDocumentsController, AdminDocumentQueueController, DocumentScannerController],
  providers: [DocumentsService, DocumentConfig, DocumentFileValidator, scannerProvider, DocumentScanService, DocumentEngineService, DocumentOrphanService, DocumentExpiryService, AdminDocumentQueueService],
})
export class DocumentsModule {}
