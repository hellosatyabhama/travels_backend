import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { PaymentAdminService } from './payment-admin.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { RefundService } from './refund.service';
import { paged } from './payment-support';
import {
  AdminPaymentOrderDto, AdminPaymentPage, AdminPaymentQuery, AdminRefundDto, AdminRefundPage, AdminRequestRefundDto, CloseExceptionDto, ExceptionQuery, ExceptionRefundDto, ItemRetryResultDto, NoteDto, NoteRequiredDto, PaymentExceptionDto, PaymentExceptionPage,
  ReasonDto, ReconItemQuery, ReconciliationItemDto, ReconciliationItemPage, ReconciliationReportDto, ReconciliationRunDto, ReconciliationRunPage, RefundQuery, RefundRequestResultDto, RetryResultDto, RunReconciliationDto,
} from './payment.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';

const KEY = { name: 'Idempotency-Key', required: true, description: '8-128 characters (letters, digits, . _ : -). Reuse it when retrying.' };

/**
 * Staff payment operations. Reads need payments:read; every state-changing action needs a recent re-authentication, an audit reason where money
 * is concerned, and its own permission. Staff can NEVER set a payment captured or a refund completed: those states come only from provider
 * evidence. Amounts are integers in paise.
 */
@ApiTags('Admin: payments')
@ApiBearerAuth()
@Controller('admin')
export class AdminPaymentController {
  constructor(private readonly admin: PaymentAdminService, private readonly refunds: RefundService) {}

  @Get('payments') @RateLimit(60, 60) @RequirePermissions('payments:read') @ApiOperation({ summary: 'Payment orders (search by status, booking, purpose, provider order or payment id)' }) @ApiOkResponse({ type: AdminPaymentPage })
  async payments(@Query() q: AdminPaymentQuery) { return paged(await this.admin.listOrders({ status: q.status, bookingId: q.bookingId, purpose: q.purpose, q: q.q, limit: q.limit, offset: q.skip }), q); }

  @Get('payments/:id') @RateLimit(60, 60) @RequirePermissions('payments:read') @ApiOperation({ summary: 'One payment order with attempts, transactions, allocations, history and cases' }) @ApiOkResponse({ type: AdminPaymentOrderDto })
  payment(@Param('id', ParseUUIDPipe) id: string) { return this.admin.getOrder(id); }

  @Get('payment-exceptions') @RateLimit(60, 60) @RequirePermissions('payments:read') @ApiOperation({ summary: 'Payment exception cases', description: 'Money received that could not be applied normally (late, excess, duplicate, mismatched or unsettled).' }) @ApiOkResponse({ type: PaymentExceptionPage })
  async exceptions(@Query() q: ExceptionQuery) { return paged(await this.admin.listExceptions({ status: q.status, kind: q.kind, bookingId: q.bookingId, limit: q.limit, offset: q.skip }), q); }

  @Get('payment-exceptions/:id') @RateLimit(60, 60) @RequirePermissions('payments:read') @ApiOperation({ summary: 'One exception case' }) @ApiOkResponse({ type: PaymentExceptionDto })
  exception(@Param('id', ParseUUIDPipe) id: string) { return this.admin.getException(id); }

  @Post('payment-exceptions/:id/retry') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('payments:reconcile') @RequireRecentAuth()
  @ApiOperation({ summary: 'Try to apply the captured payment of a case again', description: 'If it now settles the case closes as `settled`. Evidence is never changed.' }) @ApiOkResponse({ type: RetryResultDto })
  retry(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.admin.retrySettlement(id, p, ctx); }

  @Post('payment-exceptions/:id/refund') @HttpCode(201) @RateLimit(10, 60) @RequirePermissions('refunds:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Request a refund of the unallocated money of a case', description: 'Creates a refund REQUEST (still to be approved by someone else and initiated). Limited to the money that is not allocated to the booking.' }) @ApiOkResponse({ type: AdminRefundDto })
  caseRefund(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExceptionRefundDto, @ClientCtx() ctx: ClientContext) { return this.refunds.requestForException(id, p, dto.note, ctx); }

  @Post('payment-exceptions/:id/close') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('payments:reconcile') @RequireRecentAuth()
  @ApiOperation({ summary: 'Close a case with a reason', description: 'Closing needs evidence: `settled` needs an allocation, `refunded` needs the provider to have completed every refund, `accepted` is only for information-only cases.' }) @ApiOkResponse({ type: PaymentExceptionDto })
  close(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseExceptionDto, @ClientCtx() ctx: ClientContext) { return this.admin.close(id, p, dto.resolution, dto.note, ctx); }

  @Get('refunds') @RateLimit(60, 60) @RequirePermissions('refunds:read') @ApiOperation({ summary: 'Refunds' }) @ApiOkResponse({ type: AdminRefundPage })
  async list(@Query() q: RefundQuery) { return paged(await this.refunds.list({ status: q.status, bookingId: q.bookingId, limit: q.limit, offset: q.skip }), q); }

  @Get('refunds/:id') @RateLimit(60, 60) @RequirePermissions('refunds:read') @ApiOperation({ summary: 'One refund with its history and provider executions' }) @ApiOkResponse({ type: AdminRefundDto })
  one(@Param('id', ParseUUIDPipe) id: string) { return this.refunds.getAdmin(id); }

  @Post('refunds') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('refunds:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Request the refund of a cancelled booking on the customer\'s behalf', description: 'Same calculation as the customer\'s own request.' }) @ApiOkResponse({ type: RefundRequestResultDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: AdminRequestRefundDto, @ClientCtx() ctx: ClientContext) { return this.refunds.createForBookingAdmin(dto.bookingId, p, ctx); }

  @Post('refunds/:id/approve') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('refunds:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Approve a refund request', description: 'Nobody can approve a request they made themselves. Approval does not move money.' }) @ApiOkResponse({ type: AdminRefundDto })
  approve(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto, @ClientCtx() ctx: ClientContext) { return this.refunds.approve(id, p, dto.note, ctx); }

  @Post('refunds/:id/reject') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('refunds:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Reject a refund request' }) @ApiOkResponse({ type: AdminRefundDto })
  reject(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @ClientCtx() ctx: ClientContext) { return this.refunds.reject(id, p, dto.reason, ctx); }

  @Post('refunds/:id/initiate') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('refunds:process') @RequireRecentAuth() @ApiHeader(KEY)
  @ApiOperation({ summary: 'Send an approved refund to the provider', description: 'The refund becomes `succeeded` only when the provider confirms it (webhook or lookup). 503 `REFUND_OUTCOME_UNKNOWN` means the provider did not answer: the refund stays reserved and is checked automatically, never repeated blindly.' }) @ApiOkResponse({ type: AdminRefundDto })
  initiate(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) { return this.refunds.initiate(id, p, key, ctx); }
}

@ApiTags('Admin: payment reconciliation')
@ApiBearerAuth()
@Controller('admin/reconciliation')
export class AdminReconciliationController {
  constructor(private readonly recon: PaymentReconciliationService) {}

  @Post('runs') @HttpCode(200) @RateLimit(5, 60) @RequirePermissions('payments:reconcile') @RequireRecentAuth()
  @ApiOperation({ summary: 'Reconcile one business day with the provider', description: 'Compares the provider\'s payments and refunds for the day with ours and records differences with stable reason codes. Bounded; repeating a day updates the same run. It never edits payment history.' }) @ApiOkResponse({ type: ReconciliationReportDto })
  run(@CurrentUser() p: AuthPrincipal, @Body() dto: RunReconciliationDto, @ClientCtx() ctx: ClientContext) { return this.recon.run(dto.day, p.userId, ctx); }

  @Get('runs') @RateLimit(60, 60) @RequirePermissions('payments:reconcile') @ApiOperation({ summary: 'Reconciliation runs' }) @ApiOkResponse({ type: ReconciliationRunPage })
  async runs(@Query() q: PaginationDto) { return paged(await this.recon.listRuns({ limit: q.limit, offset: q.skip }), q); }

  @Get('items') @RateLimit(60, 60) @RequirePermissions('payments:reconcile') @ApiOperation({ summary: 'Reconciliation items (filter by run, match status, reason)' }) @ApiOkResponse({ type: ReconciliationItemPage })
  async items(@Query() q: ReconItemQuery) { return paged(await this.recon.listItems({ runId: q.runId, status: q.status, reason: q.reason, limit: q.limit, offset: q.skip }), q); }

  @Get('items/:id') @RateLimit(60, 60) @RequirePermissions('payments:reconcile') @ApiOperation({ summary: 'One reconciliation item' }) @ApiOkResponse({ type: ReconciliationItemDto })
  item(@Param('id', ParseUUIDPipe) id: string) { return this.recon.getItem(id); }

  @Post('items/:id/retry') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('payments:reconcile') @RequireRecentAuth()
  @ApiOperation({ summary: 'Re-verify an item with the provider', description: 'Records what the provider verifiably holds (a missing capture or refund) and applies it through the normal settlement; it never invents money.' }) @ApiOkResponse({ type: ItemRetryResultDto })
  retry(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.recon.retryItem(id, p, ctx); }

  @Post('items/:id/resolve') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('payments:reconcile') @RequireRecentAuth()
  @ApiOperation({ summary: 'Close an item with a reason', description: 'Does not change money. An item whose capture or refund is held by the provider but not recorded cannot close until it is recorded.' }) @ApiOkResponse({ type: ReconciliationItemDto })
  resolve(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteRequiredDto, @ClientCtx() ctx: ClientContext) { return this.recon.resolveItem(id, p, dto.note, ctx); }
}
