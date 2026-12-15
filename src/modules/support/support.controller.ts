import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/authorization/decorators';
import { paged } from '../dispatch/dispatch-dto-support';
import { AdminTicketDto, AdminTicketsQuery, AssignTicketDto, CreateTicketDto, MyTicketDto, MyTicketsQuery, ReopenTicketDto, ReplyDto, ResolveTicketDto, StaffReplyDto, SupportCategoryDto, TicketPage, TicketStatusDto } from './support.dto';
import { SupportService } from './support.service';

const KEY = { name: 'Idempotency-Key', required: true, description: '8-128 characters (letters, digits, . _ : -). Reuse it when retrying.' };

/** The requester's side (customers and drivers). Every read and write is scoped to the caller's own tickets; internal staff notes are never returned. */
@ApiTags('Support')
@ApiBearerAuth()
@Controller('support')
export class SupportController {
  constructor(private readonly svc: SupportService) {}

  @Get('categories') @RateLimit(60, 60) @RequirePermissions('support:create') @ApiOperation({ summary: 'Support categories' }) @ApiOkResponse({ type: [SupportCategoryDto] })
  categories() { return this.svc.categories(); }

  @Post('tickets') @HttpCode(201) @RateLimit(10, 60) @RequirePermissions('support:create') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Open a support ticket', description: 'May reference a booking, trip or (customers) payment order you own. Payment and refund complaints are conversations only: a refund is still requested through the refund workflow and approved by staff.' }) @ApiOkResponse({ type: MyTicketDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateTicketDto, @Headers('idempotency-key') key: string | undefined) { return this.svc.create(p, dto, key); }

  @Get('tickets') @RateLimit(60, 60) @RequirePermissions('support:create') @ApiOperation({ summary: 'My tickets' }) @ApiOkResponse({ type: TicketPage })
  async list(@CurrentUser() p: AuthPrincipal, @Query() q: MyTicketsQuery) { return paged(await this.svc.listMine(p.userId, { status: q.status, limit: q.limit, offset: q.skip }), q); }

  @Get('tickets/:id') @RateLimit(60, 60) @RequirePermissions('support:create') @ApiOperation({ summary: 'One of my tickets with its public messages' }) @ApiOkResponse({ type: MyTicketDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getMine(p.userId, id); }

  @Post('tickets/:id/messages') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('support:create') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Reply on my ticket', description: 'Replying to a resolved ticket reopens it. 409 TICKET_CLOSED on a closed ticket.' }) @ApiOkResponse({ type: MyTicketDto })
  reply(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplyDto, @Headers('idempotency-key') key: string | undefined) { return this.svc.replyMine(p, id, dto.body, key); }
}

@ApiTags('Admin: support')
@ApiBearerAuth()
@Controller('admin/support/tickets')
export class AdminSupportController {
  constructor(private readonly svc: SupportService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('support:read') @ApiOperation({ summary: 'Support queue (urgent first, then oldest)' }) @ApiOkResponse({ type: TicketPage })
  async list(@Query() q: AdminTicketsQuery) { return paged(await this.svc.listAdmin({ status: q.status, priority: q.priority, categoryCode: q.categoryCode, assignedTo: q.assignedTo, unassigned: q.unassigned, q: q.q, limit: q.limit, offset: q.skip }), q); }

  @Get(':id') @RateLimit(60, 60) @RequirePermissions('support:read') @ApiOperation({ summary: 'One ticket with every message (internal notes flagged), history and assignments' }) @ApiOkResponse({ type: AdminTicketDto })
  get(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getAdmin(id); }

  @Post(':id/messages') @HttpCode(201) @RateLimit(30, 60) @RequirePermissions('support:reply') @ApiOperation({ summary: 'Reply to the requester, or add an internal note (`internal: true`)' }) @ApiOkResponse({ type: AdminTicketDto })
  reply(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StaffReplyDto) { return this.svc.replyAdmin(p, id, dto.body, dto.internal === true); }

  @Post(':id/assign') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('support:assign') @ApiOperation({ summary: 'Assign the ticket to a staff member' }) @ApiOkResponse({ type: AdminTicketDto })
  assign(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignTicketDto) { return this.svc.assign(p, id, dto.assigneeUserId); }

  @Post(':id/status') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('support:reply') @ApiOperation({ summary: 'Move the ticket to in_progress, pending_customer or escalated', description: 'Resolving, closing and reopening have their own endpoints. 409 INVALID_TICKET_TRANSITION.' }) @ApiOkResponse({ type: AdminTicketDto })
  status(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TicketStatusDto) { return this.svc.setStatus(p, id, dto.status, dto.reason ?? null); }

  @Post(':id/resolve') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('support:resolve') @ApiOperation({ summary: 'Resolve the ticket', description: 'The resolution text is sent to the requester as a public message. It grants no refund or compensation.' }) @ApiOkResponse({ type: AdminTicketDto })
  resolve(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveTicketDto) { return this.svc.setStatus(p, id, 'resolved', 'resolved', dto.resolution); }

  @Post(':id/close') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('support:resolve') @ApiOperation({ summary: 'Close a resolved ticket (final)' }) @ApiOkResponse({ type: AdminTicketDto })
  close(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.setStatus(p, id, 'closed', 'closed'); }

  @Post(':id/reopen') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('support:resolve') @ApiOperation({ summary: 'Reopen a resolved ticket' }) @ApiOkResponse({ type: AdminTicketDto })
  reopen(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReopenTicketDto) { return this.svc.setStatus(p, id, 'open', dto.reason); }
}
