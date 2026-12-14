import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { CleanText } from '../../customers/dto/transforms';

export class DocumentTypeRefDto {
  @ApiProperty({ example: 'PARTNER_BUSINESS_REGISTRATION' }) code: string;
  @ApiProperty() name: string;
  @ApiProperty() requiresExpiry: boolean;
}
export class DocumentFileInfoDto {
  @ApiProperty({ description: 'Sanitised display name; never a storage path.', example: 'registration.pdf' }) fileName: string;
  @ApiProperty({ enum: ['application/pdf', 'image/jpeg', 'image/png'] }) mimeType: string;
  @ApiProperty() sizeBytes: number;
  @ApiProperty({ description: 'SHA-256 of the stored bytes (integrity reference).' }) sha256: string;
}
export class DocumentScanDto {
  @ApiProperty({ enum: ['pending', 'clean', 'infected', 'failed'], description: 'Malware-scan state. Independent of review: a clean scan does not mean the document is genuine.' }) status: string;
  @ApiProperty({ nullable: true }) engine: string | null;
  @ApiProperty({ nullable: true }) scannedAt: string | null;
  @ApiProperty({ nullable: true, description: 'Safe failure code (for example SCANNER_NOT_CONFIGURED, SCAN_TIMEOUT).' }) failureCode: string | null;
  @ApiProperty() attempts: number;
}
export class DocumentDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['partner', 'vehicle', 'driver'] }) ownerKind: string;
  @ApiProperty() ownerId: string;
  @ApiProperty({ type: DocumentTypeRefDto }) documentType: DocumentTypeRefDto;
  @ApiProperty({ enum: ['uploaded', 'under_review', 'approved', 'rejected', 'expired', 'superseded'], description: 'Administrative verification state (independent of the scan).' }) status: string;
  @ApiProperty({ nullable: true, example: '2026-01-31' }) issuedOn: string | null;
  @ApiProperty({ nullable: true, example: '2028-01-30' }) expiresOn: string | null;
  @ApiProperty({ type: DocumentFileInfoDto }) file: DocumentFileInfoDto;
  @ApiProperty({ type: DocumentScanDto }) scan: DocumentScanDto;
  @ApiProperty({ description: 'True until the file has a clean scan for its exact content. Quarantined documents cannot be downloaded, reviewed or approved.' }) quarantined: boolean;
  @ApiProperty({ nullable: true }) reviewedAt: string | null;
  @ApiProperty({ nullable: true }) rejectionReason: string | null;
  @ApiProperty() createdAt: string;
  @ApiProperty({ isArray: true, enum: ['start_review', 'approve', 'reject', 'requeue_scan', 'download'] }) allowedActions: string[];
}
export class DocumentListDto { @ApiProperty({ type: [DocumentDto] }) items: DocumentDto[]; }

export class RejectDocumentDto {
  @ApiProperty({ minLength: 5, maxLength: 500, example: 'The document is not legible.' })
  @CleanText() @IsString() @IsNotEmpty() @MinLength(5) @MaxLength(500) reason: string;
}

export class ScannerStatusDto {
  @ApiProperty({ enum: ['none', 'clamav', 'test-scanner'] }) provider: string;
  @ApiProperty({ description: 'False means every document stays quarantined.' }) available: boolean;
  @ApiPropertyOptional({ nullable: true }) version: string | null;
  @ApiProperty() pendingFiles: number;
  @ApiProperty() failedFiles: number;
}
