import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { page } from '../dispatch/dispatch-dto-support';

const TYPES = ['sos', 'accident', 'harassment', 'breakdown', 'route_deviation', 'medical', 'other'];
const REPORT_TYPES = TYPES.filter((t) => t !== 'sos');
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const STATUSES = ['open', 'acknowledged', 'in_progress', 'resolved', 'closed'];
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

class LocationFields {
  @ApiPropertyOptional({ description: 'Optional. Send it only if the user chose to share it; both latitude and longitude, or neither. It is stored once with this request: nothing tracks the user.' }) @IsOptional() @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(-180) @Max(180) longitude?: number;
}
export class SosDto extends LocationFields {
  @ApiPropertyOptional({ description: 'The trip you are on. It must be yours.' }) @IsOptional() @IsUUID() tripId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}
export class ReportIncidentDto extends LocationFields {
  @ApiProperty({ enum: REPORT_TYPES }) @IsIn(REPORT_TYPES) type: string;
  @ApiProperty() @IsString() @Length(3, 2000) description: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() tripId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
}
export class ContactDto {
  @ApiProperty() @IsString() @Length(2, 120) fullName: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) relationship?: string;
  @ApiProperty({ example: '+910000000000', description: 'E.164.' }) @Matches(/^\+[1-9]\d{6,14}$/, { message: 'phone must be in E.164 format' }) phone: string;
  @ApiPropertyOptional({ description: 'The first contact is primary automatically. Making another primary demotes the old one.' }) @IsOptional() @IsBoolean() isPrimary?: boolean;
}
export class UpdateContactDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 120) fullName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) relationship?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\+[1-9]\d{6,14}$/, { message: 'phone must be in E.164 format' }) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPrimary?: boolean;
}
export class IncidentsQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsIn(STATUSES) status?: string;
  @ApiPropertyOptional({ enum: SEVERITIES }) @IsOptional() @IsIn(SEVERITIES) severity?: string;
  @ApiPropertyOptional({ enum: TYPES }) @IsOptional() @IsIn(TYPES) type?: string;
  @ApiPropertyOptional({ description: 'Only incidents still being handled (open, acknowledged, in progress).' }) @IsOptional() @Transform(bool) @IsBoolean() open?: boolean;
}
export class EscalateIncidentDto {
  @ApiProperty() @IsString() @Length(3, 500) reason: string;
  @ApiPropertyOptional({ enum: ['high', 'critical'], default: 'critical' }) @IsOptional() @IsIn(['high', 'critical']) severity?: 'high' | 'critical';
}
export class IncidentNoteDto { @ApiProperty() @IsString() @Length(1, 2000) note: string }
export class ResolveIncidentDto {
  @ApiProperty() @IsString() @Length(3, 2000) resolution: string;
  @ApiPropertyOptional({ default: false, description: 'Mark the SOS alert a false alarm.' }) @IsOptional() @IsBoolean() falseAlarm?: boolean;
}

export class SosResultDto {
  @ApiProperty() alertId: string; @ApiProperty() incidentId: string; @ApiProperty() status: string;
  @ApiProperty({ description: 'true when you already had an open alert for this trip: the same alert is returned.' }) duplicate: boolean;
  @ApiProperty({ description: 'Always shown to the user: the alert is recorded for SB Travels staff and does NOT call any emergency service.' }) notice: string;
}
export class MyIncidentDto {
  @ApiProperty() id: string; @ApiProperty({ enum: TYPES }) type: string; @ApiProperty({ enum: STATUSES }) status: string;
  @ApiPropertyOptional({ nullable: true }) tripId: string | null; @ApiPropertyOptional({ nullable: true }) bookingId: string | null; @ApiPropertyOptional({ nullable: true }) description?: string | null;
  @ApiProperty() reportedAt: string; @ApiPropertyOptional({ nullable: true }) acknowledgedAt?: string | null; @ApiPropertyOptional({ nullable: true }) resolvedAt: string | null;
  @ApiPropertyOptional({ description: 'Present on a new report.' }) notice?: string;
}
export const MyIncidentPage = page(MyIncidentDto, 'MyIncidentPage');
export class ContactViewDto { @ApiProperty() id: string; @ApiProperty() fullName: string; @ApiPropertyOptional({ nullable: true }) relationship: string | null; @ApiProperty() phone: string; @ApiProperty() isPrimary: boolean; @ApiPropertyOptional() createdAt?: string }
export class AdminIncidentHeadDto {
  @ApiProperty() id: string; @ApiProperty({ enum: TYPES }) type: string; @ApiProperty({ enum: SEVERITIES }) severity: string; @ApiProperty({ enum: STATUSES }) status: string;
  @ApiPropertyOptional({ nullable: true }) tripId: string | null; @ApiPropertyOptional({ nullable: true }) bookingId: string | null; @ApiProperty() reportedBy: string; @ApiProperty() reportedAt: string;
  @ApiPropertyOptional({ nullable: true, description: 'The responsible staff member: the first to acknowledge.' }) acknowledgedBy: string | null; @ApiPropertyOptional({ nullable: true }) acknowledgedAt: string | null; @ApiPropertyOptional({ nullable: true }) resolvedAt: string | null;
}
export const AdminIncidentPage = page(AdminIncidentHeadDto, 'AdminIncidentPage');
export class AdminIncidentDto extends AdminIncidentHeadDto {
  @ApiPropertyOptional({ nullable: true }) description: string | null; @ApiProperty() reporterName: string; @ApiProperty() reporterType: string; @ApiPropertyOptional({ nullable: true }) resolutionNotes: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Only when the reporter sent one. Never tracked.' }) location: { latitude: number; longitude: number; source: string } | null;
  @ApiProperty() alerts: Array<{ id: string; status: string; triggeredAt: string; acknowledgedAt: string | null }>;
  @ApiProperty({ description: 'The response timeline (reported, acknowledged, escalated, note, resolved, closed).' }) timeline: Array<{ type: string; actorUserId: string | null; notes: string | null; at: string }>;
}
export class IncidentContactsDto { @ApiProperty({ type: [ContactViewDto] }) emergencyContacts: ContactViewDto[] }
