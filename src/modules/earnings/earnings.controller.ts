// @db-gen:manual
import { FinanceMoney } from '../finance/money-response.interceptor';
import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags, ApiCreatedResponse } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, PartnerScoped, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { FinanceDoc, paged, rid, FinanceObject } from '../finance/finance-http';
import { AdminEarningQuery, BalancesDto, CreateRuleDto, CreateVersionDto, EarningPage, EarningQuery, FinanceReasonDto, StatementQuery, TripIdDto } from '../finance/finance.dto';
import { FinanceActors } from '../finance/finance-support';
import { EarningsService } from './earnings.service';

const range = (q: StatementQuery) => {
  const from = new Date(q.from); const to = new Date(q.to);
  if (!(to > from) || to.getTime() - from.getTime() > 366 * 86_400_000) throw new BadRequestException({ message: 'STATEMENT_RANGE_INVALID: to must be after from and within 366 days', code: 'STATEMENT_RANGE_INVALID' });
  return { from, to };
};

/** A driver's own earnings. The driver is ALWAYS the authenticated account's profile; no driver id is accepted from the client. */
@ApiTags('Earnings - driver')
@ApiBearerAuth()
@FinanceMoney()
@Controller('driver/earnings')
export class DriverEarningsController {
  constructor(private readonly earnings: EarningsService, private readonly actors: FinanceActors) {}

  @Get('summary') @RateLimit(60, 60) @RequirePermissions('earnings:read_own') @FinanceDoc('earnings:read_own', { scope: 'own earnings' })
  @ApiOperation({ summary: 'My balances', description: 'Pending, on hold, available, reserved (in a settlement or payout) and paid. Derived from the earnings; integer minor units.' }) @ApiOkResponse({ type: BalancesDto })
  async summary(@CurrentUser() p: AuthPrincipal) { return this.earnings.balances('driver', await this.actors.driverId(p.userId)); }

  @Get() @RateLimit(60, 60) @RequirePermissions('earnings:read_own') @FinanceDoc('earnings:read_own', { scope: 'own earnings' })
  @ApiOperation({ summary: 'My trip-wise earnings (history)' }) @ApiOkResponse({ type: EarningPage })
  async list(@CurrentUser() p: AuthPrincipal, @Query() q: EarningQuery) { return paged(await this.earnings.list('driver', await this.actors.driverId(p.userId), q), q); }

  @Get('statement') @RateLimit(20, 60) @RequirePermissions('earnings:read_own') @FinanceDoc('earnings:read_own', { scope: 'own earnings' })
  @ApiOperation({ summary: 'My earnings statement for a period', description: 'Totals by status plus up to 500 lines. The period is at most 366 days.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async statement(@CurrentUser() p: AuthPrincipal, @Query() q: StatementQuery) { const r = range(q); return this.earnings.statement('driver', await this.actors.driverId(p.userId), r.from, r.to); }
}

/** A fleet partner's own earnings, scoped to ONE partner through active membership (the partner comes from the route and is verified, never trusted). */
@ApiTags('Earnings - fleet partner')
@ApiBearerAuth()
@FinanceMoney()
@Controller('partners/:partnerId/earnings')
export class PartnerEarningsController {
  constructor(private readonly earnings: EarningsService) {}

  @Get('summary') @RateLimit(60, 60) @PartnerScoped('partnerId', 'partner_earnings:read') @FinanceDoc('partner_earnings:read', { scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Partner balances' }) @ApiOkResponse({ type: BalancesDto })
  async summary(@Param('partnerId', ParseUUIDPipe) partnerId: string) { return this.earnings.balances('fleet_partner', partnerId); }

  @Get() @RateLimit(60, 60) @PartnerScoped('partnerId', 'partner_earnings:read') @FinanceDoc('partner_earnings:read', { scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Partner trip-wise earnings (filter by vehicle)' }) @ApiOkResponse({ type: EarningPage })
  async list(@Param('partnerId', ParseUUIDPipe) partnerId: string, @Query() q: EarningQuery) { return paged(await this.earnings.list('fleet_partner', partnerId, q), q); }

  @Get('vehicles') @RateLimit(30, 60) @PartnerScoped('partnerId', 'partner_earnings:read') @FinanceDoc('partner_earnings:read', { scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Vehicle-wise earnings of the partner', description: 'Grouped by the vehicle recorded in each earning\'s immutable beneficiary snapshot, so a later change of vehicle ownership never moves past earnings.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async vehicles(@Param('partnerId', ParseUUIDPipe) partnerId: string) { return this.earnings.byVehicle(partnerId); }

  @Get('statement') @RateLimit(20, 60) @PartnerScoped('partnerId', 'partner_earnings:read') @FinanceDoc('partner_earnings:read', { scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Partner earnings statement for a period' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async statement(@Param('partnerId', ParseUUIDPipe) partnerId: string, @Query() q: StatementQuery) { const r = range(q); return this.earnings.statement('fleet_partner', partnerId, r.from, r.to); }
}

/** Staff: earnings, commission policies. Policy publication and reversal need a recent authentication. */
@ApiTags('Earnings - staff')
@ApiBearerAuth()
@FinanceMoney()
@Controller('admin/finance')
export class AdminEarningsController {
  constructor(private readonly earnings: EarningsService) {}

  @Get('earnings') @RateLimit(60, 60) @RequirePermissions('earnings:read') @FinanceDoc('earnings:read')
  @ApiOperation({ summary: 'Earnings of drivers or fleet partners' }) @ApiOkResponse({ type: EarningPage })
  async list(@Query() q: AdminEarningQuery) { return paged(await this.earnings.adminList(q), q); }

  @Post('earnings/recognize') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('earnings:manage') @FinanceDoc('earnings:manage', { flag: 'FINANCE_EARNINGS_ENABLED' })
  @ApiOperation({ summary: 'Recognise the earning of a completed trip', description: 'Idempotent. 422 (with a financial exception) when the compensation model, commission basis, rounding policy or a published commission policy is missing, or the beneficiary cannot be resolved. Exactly one beneficiary is chosen.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async recognize(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: TripIdDto) { return this.earnings.recognize(p.userId, b.tripId, rid(req)); }

  @Post('earnings/release') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('earnings:manage') @FinanceDoc('earnings:manage', { flag: 'FINANCE_EARNING_HOLD_HOURS' })
  @ApiOperation({ summary: 'Make pending earnings available once the hold has passed', description: 'Refused while FINANCE_EARNING_HOLD_HOURS is unset. An earning with an open or completed refund on its booking stays pending.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async release(@CurrentUser() p: AuthPrincipal) { return this.earnings.releaseAvailable(p.userId); }

  @Post('earnings/:kind/:id/reverse') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('earnings:manage') @RequireRecentAuth() @FinanceDoc('earnings:manage', { stepUp: true })
  @ApiOperation({ summary: 'Reverse an unsettled earning', description: 'Posts the mirror journal when one exists. A settled earning is NOT reversed: 422 SETTLED_EARNING_RECOVERY_BLOCKED and a financial exception (recovery policy is undecided).' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async reverse(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('kind') kind: string, @Param('id', ParseUUIDPipe) id: string, @Body() b: FinanceReasonDto) {
    if (kind !== 'driver' && kind !== 'fleet_partner') throw new BadRequestException({ message: 'kind must be driver or fleet_partner', code: 'INVALID_KIND' });
    return this.earnings.reverse(p.userId, kind, id, b.reason, rid(req));
  }

  @Get('commission-rules') @RateLimit(30, 60) @RequirePermissions('earnings:read') @FinanceDoc('earnings:read')
  @ApiOperation({ summary: 'Commission rules with their versions' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async rules() { return this.earnings.listRules(); }

  @Post('commission-rules') @RateLimit(10, 60) @RequirePermissions('finance:manage_policies') @FinanceDoc('finance:manage_policies')
  @ApiOperation({ summary: 'Create a commission rule (driver, fleet partner or default scope)', description: 'No rule is seeded and none has a default rate.' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async createRule(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: CreateRuleDto) { return this.earnings.createRule(p.userId, b, rid(req)); }

  @Post('commission-rules/:id/versions') @RateLimit(10, 60) @RequirePermissions('finance:manage_policies') @FinanceDoc('finance:manage_policies')
  @ApiOperation({ summary: 'Add a draft version (percentage and optional fixed fee, effective dates) to a rule' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async createVersion(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: CreateVersionDto) { return this.earnings.createVersion(p.userId, id, b, rid(req)); }

  @Post('commission-versions/:id/publish') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('finance:manage_policies') @RequireRecentAuth() @FinanceDoc('finance:manage_policies', { stepUp: true })
  @ApiOperation({ summary: 'Publish a commission version (immutable afterwards; overlapping periods of one rule are refused)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async publishVersion(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string) { return this.earnings.publishVersion(p.userId, id, rid(req)); }
}
