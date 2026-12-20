// @db-gen:manual
import { FinanceMoney } from '../finance/money-response.interceptor';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { FinanceDoc, paged, rid, FinanceObject } from '../finance/finance-http';
import { ExceptionQuery, ResolveExceptionDto, RunFinanceReconciliationDto } from '../finance/finance.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ReconciliationService } from './reconciliation.service';

/** Financial reconciliation. A run is read-only with respect to financial records; resolving an exception records what was done, it changes no amount. */
@ApiTags('Reconciliation - financial')
@ApiBearerAuth()
@FinanceMoney()
@Controller('admin/finance/reconciliation')
export class ReconciliationController {
  constructor(private readonly svc: ReconciliationService) {}

  @Post('runs') @HttpCode(200) @RateLimit(5, 60) @RequirePermissions('finance:reconcile') @FinanceDoc('finance:reconcile')
  @ApiOperation({ summary: 'Run financial reconciliation checks', description: 'Compares authoritative records with each other and raises idempotent financial exceptions. Each check is bounded; the run reports when a bound was hit. Never edits a financial record.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async run(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: RunFinanceReconciliationDto) { return this.svc.run(p.userId, b.type, rid(req)); }

  @Get('runs') @RateLimit(30, 60) @RequirePermissions('finance:reconcile') @FinanceDoc('finance:reconcile')
  @ApiOperation({ summary: 'Reconciliation runs' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async runs(@Query() q: PaginationDto) { return paged(await this.svc.runs(q), q); }

  @Get('exceptions') @RateLimit(60, 60) @RequirePermissions('finance:reconcile') @FinanceDoc('finance:reconcile')
  @ApiOperation({ summary: 'Financial exceptions (blocked operations and discrepancies)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async exceptions(@Query() q: ExceptionQuery) { return paged(await this.svc.exceptionList(q), q); }

  @Post('exceptions/:id/resolve') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('finance:resolve_exceptions') @RequireRecentAuth() @FinanceDoc('finance:resolve_exceptions', { stepUp: true })
  @ApiOperation({ summary: 'Move an exception under review, resolve or dismiss it', description: 'Records the note and the reference of the audited adjustment that corrected the cause. It does not itself change any financial record.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async resolve(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: ResolveExceptionDto) { return this.svc.resolve(p.userId, id, b, rid(req)); }
}
