import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { page } from '../dispatch/dispatch-dto-support';

const STATUSES = ['open', 'in_progress', 'pending_customer', 'escalated', 'resolved', 'closed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

export class CreateTicketDto {
  @ApiProperty({ example: 'BOOKING_ISSUE', description: 'A code from GET /support/categories.' }) @IsString() @Length(2, 40) categoryCode: string;
  @ApiProperty() @IsString() @Length(3, 200) subject: string;
  @ApiProperty() @IsString() @Length(3, 4000) description: string;
  @ApiPropertyOptional({ description: 'A booking you own (customer) or are assigned to (driver).' }) @IsOptional() @IsUUID() bookingId?: string;
  @ApiPropertyOptional({ description: 'A trip of such a booking.' }) @IsOptional() @IsUUID() tripId?: string;
  @ApiPropertyOptional({ description: 'Customers only: a payment order of your booking. Linking it gives support context; it never changes a payment or refund.' }) @IsOptional() @IsUUID() paymentOrderId?: string;
}
export class ReplyDto { @ApiProperty() @IsString() @Length(1, 4000) body: string }
export class StaffReplyDto {
  @ApiProperty() @IsString() @Length(1, 4000) body: string;
  @ApiPropertyOptional({ default: false, description: 'true: an internal staff note. It is never returned to the customer or driver and never leaves the platform in an event.' }) @IsOptional() @IsBoolean() internal?: boolean;
}
export class AssignTicketDto { @ApiProperty({ description: 'An active staff user.' }) @IsUUID() assigneeUserId: string }
export class TicketStatusDto {
  @ApiProperty({ enum: ['in_progress', 'pending_customer', 'escalated'] }) @IsIn(['in_progress', 'pending_customer', 'escalated']) status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
export class ResolveTicketDto { @ApiProperty({ description: 'Shown to the requester as the closing message.' }) @IsString() @Length(3, 4000) resolution: string }
export class ReopenTicketDto { @ApiProperty() @IsString() @Length(3, 500) reason: string }
export class MyTicketsQuery extends PaginationDto { @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsIn(STATUSES) status?: string }
export class AdminTicketsQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsIn(STATUSES) status?: string;
  @ApiPropertyOptional({ enum: PRIORITIES }) @IsOptional() @IsIn(PRIORITIES) priority?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) categoryCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() assignedTo?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(bool) @IsBoolean() unassigned?: boolean;
  @ApiPropertyOptional({ description: 'Ticket number prefix.' }) @IsOptional() @IsString() @MaxLength(40) q?: string;
}

export class SupportCategoryDto { @ApiProperty() code: string; @ApiProperty() name: string; @ApiProperty({ enum: PRIORITIES }) defaultPriority: string; @ApiProperty() requiresBooking: boolean }
export class TicketHeadDto {
  @ApiProperty() id: string; @ApiProperty() ticketNumber: string; @ApiProperty() category: string; @ApiProperty() subject: string; @ApiProperty({ enum: PRIORITIES }) priority: string; @ApiProperty({ enum: STATUSES }) status: string;
  @ApiPropertyOptional({ nullable: true }) bookingId: string | null; @ApiPropertyOptional({ nullable: true }) tripId: string | null; @ApiPropertyOptional({ nullable: true }) paymentOrderId: string | null;
  @ApiProperty() createdAt: string; @ApiProperty() updatedAt: string; @ApiPropertyOptional({ nullable: true }) resolvedAt: string | null;
}
export const TicketPage = page(TicketHeadDto, 'SupportTicketPage');
export class TicketMessageDto { @ApiProperty() id: string; @ApiProperty({ enum: ['me', 'support'] }) from: string; @ApiProperty() body: string; @ApiProperty() at: string }
export class MyTicketDto extends TicketHeadDto {
  @ApiProperty() description: string;
  @ApiProperty({ type: [TicketMessageDto], description: 'Public messages only. Internal staff notes are never included.' }) messages: TicketMessageDto[];
}
export class AdminTicketDto extends TicketHeadDto {
  @ApiProperty() description: string; @ApiProperty() requesterType: string; @ApiProperty() requesterUserId: string; @ApiProperty() requesterName: string;
  @ApiPropertyOptional({ nullable: true }) assignedTo: string | null; @ApiPropertyOptional({ nullable: true }) team: string | null; @ApiProperty() reopenedCount: number;
  @ApiPropertyOptional({ nullable: true, description: 'Always null: no support SLA has been approved.' }) slaDueAt: string | null;
  @ApiProperty({ description: 'All messages, internal notes flagged `internal: true`.' }) messages: Array<{ id: string; internal: boolean; authorUserId: string; authorName: string; body: string; at: string }>;
  @ApiProperty() history: Array<{ from: string | null; to: string; actorUserId: string | null; reason: string | null; at: string }>;
  @ApiProperty() assignments: Array<{ assignedTo: string; assigneeName: string; assignedBy: string | null; assignedAt: string; unassignedAt: string | null }>;
}
