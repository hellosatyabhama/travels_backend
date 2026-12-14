import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export const QUEUES = ['review', 'awaiting_scan', 'expiring', 'expired'] as const;
export const OWNER_KINDS = ['partner', 'vehicle', 'driver'] as const;

export class DocumentQueueQueryDto extends PaginationDto {
  @ApiProperty({ enum: QUEUES, description: 'review: scanned clean, waiting for staff (uploaded or under_review). awaiting_scan: uploaded but not scanned clean yet (pending, failed or infected). expiring: approved and expiring within `withinDays`. expired: approved but past its expiry date, or already marked expired.' })
  @IsIn(QUEUES) queue: (typeof QUEUES)[number];
  @ApiPropertyOptional({ enum: OWNER_KINDS }) @IsOptional() @IsIn(OWNER_KINDS) ownerKind?: (typeof OWNER_KINDS)[number];
  @ApiPropertyOptional({ example: 'DRIVER_LICENCE', description: 'Document type code.' }) @IsOptional() @IsString() @Matches(/^[A-Z0-9_]{2,60}$/) documentType?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Only documents of this partner, its vehicles and its drivers.' }) @IsOptional() @IsUUID() partnerId?: string;
  @ApiPropertyOptional({ default: 30, minimum: 1, maximum: 180, description: 'Window for the expiring queue.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(180) withinDays?: number;
}

export class DocumentQueueItemDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: OWNER_KINDS }) ownerKind: string;
  @ApiProperty({ format: 'uuid' }) ownerId: string;
  @ApiProperty({ nullable: true, description: 'Driver display name, vehicle registration number or partner legal name.' }) ownerLabel: string | null;
  @ApiProperty({ nullable: true, format: 'uuid' }) partnerId: string | null;
  @ApiProperty({ example: 'DRIVER_LICENCE' }) documentType: string;
  @ApiProperty({ enum: ['uploaded', 'under_review', 'approved', 'rejected', 'expired', 'superseded'] }) status: string;
  @ApiProperty({ enum: ['pending', 'clean', 'infected', 'failed'] }) scanStatus: string;
  @ApiProperty({ nullable: true, example: '2027-03-31' }) expiresOn: string | null;
  @ApiProperty({ nullable: true, description: 'Whole days from today (business time zone) to the expiry date; negative when expired.' }) daysToExpiry: number | null;
  @ApiProperty() submittedAt: string;
}

export class DocumentQueueDto {
  @ApiProperty({ type: [DocumentQueueItemDto] }) items: DocumentQueueItemDto[];
  @ApiProperty() pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}
