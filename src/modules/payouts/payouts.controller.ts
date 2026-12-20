// @db-gen:manual
import { FinanceMoney } from '../finance/money-response.interceptor';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags, ApiCreatedResponse } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, PartnerScoped, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { FinanceDoc, paged, rid, FinanceObject } from '../finance/finance-http';
import { CreateDestinationDto, CreatePayoutDto, GenerateSettlementDto, PayoutDto, PayoutPage, FinanceReasonDto, ResolvePayoutDto, SettlementPage, StatusQuery, DestinationDto } from '../finance/finance.dto';
import { FinanceActors } from '../finance/finance-support';
import { DestinationsService, Owner } from './destinations.service';
import { PayoutsService } from './payouts.service';
import { PayoutProviderRegistry } from './provider/payout-provider';
import { SettlementsService } from './settlements.service';

/** Self-service finance of a beneficiary. Shared by the driver and the fleet-partner controllers; the owner is resolved by the caller, never read from the request body. */
class SelfFinance {
  constructor(protected readonly settlements: SettlementsService, protected readonly payouts: PayoutsService, protected readonly destinations: DestinationsService) {}
  protected listSettlements(o: Owner, q: StatusQuery) { return this.settlements.list(q, o).then((r) => paged(r, q)); }
  protected listPayouts(o: Owner, q: StatusQuery) { return this.payouts.list(q, o).then((r) => paged(r, q)); }
}

@ApiTags('Payouts - driver')
@ApiBearerAuth()
@FinanceMoney()
@Controller('driver/finance')
export class DriverPayoutsController extends SelfFinance {
  constructor(settlements: SettlementsService, payouts: PayoutsService, destinations: DestinationsService, private readonly actors: FinanceActors) { super(settlements, payouts, destinations); }
  private owner = async (p: AuthPrincipal): Promise<Owner> => ({ kind: 'driver', id: await this.actors.driverId(p.userId) });

  @Get('settlements') @RateLimit(60, 60) @RequirePermissions('earnings:read_own') @FinanceDoc('earnings:read_own', { scope: 'own settlements' })
  @ApiOperation({ summary: 'My settlements' }) @ApiOkResponse({ type: SettlementPage })
  async settlementList(@CurrentUser() p: AuthPrincipal, @Query() q: StatusQuery) { return this.listSettlements(await this.owner(p), q); }

  @Get('payouts') @RateLimit(60, 60) @RequirePermissions('payouts:read_own') @FinanceDoc('payouts:read_own', { scope: 'own payouts' })
  @ApiOperation({ summary: 'My payout history (destination shown masked)' }) @ApiOkResponse({ type: PayoutPage })
  async payoutList(@CurrentUser() p: AuthPrincipal, @Query() q: StatusQuery) { return this.listPayouts(await this.owner(p), q); }

  @Post('payouts') @RateLimit(10, 60) @RequirePermissions('payouts:request_own') @FinanceDoc('payouts:request_own', { scope: 'own settlements', flag: 'FINANCE_SELF_PAYOUT_REQUESTS_ENABLED' })
  @ApiOperation({ summary: 'Request the payout of one of my approved settlements', description: 'Reserves the funds. Needs a verified destination of mine. 422 PAYOUT_REQUESTS_DISABLED while beneficiary requests are not approved (D-FIN-26). Staff approve it separately.' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async requestPayout(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: CreatePayoutDto) { return this.payouts.create(p.userId, b, { owner: await this.owner(p), requestId: rid(req) }); }

  @Get('payout-accounts') @RateLimit(60, 60) @RequirePermissions('payout_accounts:manage_own') @FinanceDoc('payout_accounts:manage_own', { scope: 'own destinations' })
  @ApiOperation({ summary: 'My payout destinations (masked)' }) @ApiOkResponse({ type: [DestinationDto] })
  async accounts(@CurrentUser() p: AuthPrincipal) { return this.destinations.list(await this.owner(p)); }

  @Post('payout-accounts') @RateLimit(5, 60) @RequirePermissions('payout_accounts:manage_own') @RequireRecentAuth() @FinanceDoc('payout_accounts:manage_own', { stepUp: true, scope: 'own destinations' })
  @ApiOperation({ summary: 'Register a payout destination', description: 'The identifier is encrypted and never returned. A destination cannot be edited: register a new one. It must be verified by staff before it can receive a payout.' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async addAccount(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: CreateDestinationDto) { return this.destinations.create(p.userId, await this.owner(p), b, rid(req)); }

  @Post('payout-accounts/:id/disable') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('payout_accounts:manage_own') @RequireRecentAuth() @FinanceDoc('payout_accounts:manage_own', { stepUp: true, scope: 'own destinations' })
  @ApiOperation({ summary: 'Disable a destination (cancels its payouts that were not yet submitted)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async disable(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string) { return this.destinations.disable(p.userId, await this.owner(p), id, rid(req)); }
}

@ApiTags('Payouts - fleet partner')
@ApiBearerAuth()
@FinanceMoney()
@Controller('partners/:partnerId/finance')
export class PartnerPayoutsController extends SelfFinance {
  constructor(settlements: SettlementsService, payouts: PayoutsService, destinations: DestinationsService) { super(settlements, payouts, destinations); }
  private owner = (partnerId: string): Owner => ({ kind: 'fleet_partner', id: partnerId });

  @Get('settlements') @RateLimit(60, 60) @PartnerScoped('partnerId', 'partner_earnings:read') @FinanceDoc('partner_earnings:read', { scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Partner settlements' }) @ApiOkResponse({ type: SettlementPage })
  async settlementList(@Param('partnerId', ParseUUIDPipe) id: string, @Query() q: StatusQuery) { return this.listSettlements(this.owner(id), q); }

  @Get('payouts') @RateLimit(60, 60) @PartnerScoped('partnerId', 'payouts:read_own') @FinanceDoc('payouts:read_own', { scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Partner payout history (destination shown masked)' }) @ApiOkResponse({ type: PayoutPage })
  async payoutList(@Param('partnerId', ParseUUIDPipe) id: string, @Query() q: StatusQuery) { return this.listPayouts(this.owner(id), q); }

  @Post('payouts') @RateLimit(10, 60) @PartnerScoped('partnerId', 'payouts:request_own') @FinanceDoc('payouts:request_own', { scope: 'own partner (membership checked)', flag: 'FINANCE_SELF_PAYOUT_REQUESTS_ENABLED' })
  @ApiOperation({ summary: 'Request the payout of an approved partner settlement' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async requestPayout(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('partnerId', ParseUUIDPipe) id: string, @Body() b: CreatePayoutDto) { return this.payouts.create(p.userId, b, { owner: this.owner(id), requestId: rid(req) }); }

  @Get('payout-accounts') @RateLimit(60, 60) @PartnerScoped('partnerId', 'payout_accounts:manage_own') @FinanceDoc('payout_accounts:manage_own', { scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Partner payout destinations (masked)' }) @ApiOkResponse({ type: [DestinationDto] })
  async accounts(@Param('partnerId', ParseUUIDPipe) id: string) { return this.destinations.list(this.owner(id)); }

  @Post('payout-accounts') @RateLimit(5, 60) @PartnerScoped('partnerId', 'payout_accounts:manage_own') @RequireRecentAuth() @FinanceDoc('payout_accounts:manage_own', { stepUp: true, scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Register a partner payout destination (encrypted, never returned, verified by staff)' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async addAccount(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('partnerId', ParseUUIDPipe) id: string, @Body() b: CreateDestinationDto) { return this.destinations.create(p.userId, this.owner(id), b, rid(req)); }

  @Post('payout-accounts/:id/disable') @HttpCode(200) @RateLimit(10, 60) @PartnerScoped('partnerId', 'payout_accounts:manage_own') @RequireRecentAuth() @FinanceDoc('payout_accounts:manage_own', { stepUp: true, scope: 'own partner (membership checked)' })
  @ApiOperation({ summary: 'Disable a partner destination' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async disable(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('partnerId', ParseUUIDPipe) partnerId: string, @Param('id', ParseUUIDPipe) id: string) { return this.destinations.disable(p.userId, this.owner(partnerId), id, rid(req)); }
}

/** Staff settlement and payout operations. The requester can never review, approve or resolve their own payout; sensitive steps need a recent authentication. */
@ApiTags('Payouts - staff')
@ApiBearerAuth()
@FinanceMoney()
@Controller('admin/finance')
export class AdminPayoutsController {
  constructor(private readonly settlements: SettlementsService, private readonly payouts: PayoutsService, private readonly destinations: DestinationsService, private readonly providers: PayoutProviderRegistry) {}

  @Get('settlements') @RateLimit(60, 60) @RequirePermissions('settlements:read') @FinanceDoc('settlements:read')
  @ApiOperation({ summary: 'Settlements' }) @ApiOkResponse({ type: SettlementPage })
  async settlementList(@Query() q: StatusQuery) { return paged(await this.settlements.list(q), q); }

  @Get('settlements/:id') @RateLimit(60, 60) @RequirePermissions('settlements:read') @FinanceDoc('settlements:read')
  @ApiOperation({ summary: 'Settlement with its earnings' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async settlementDetail(@Param('id', ParseUUIDPipe) id: string) { return this.settlements.detail(id); }

  @Post('settlements') @RateLimit(10, 60) @RequirePermissions('earnings:manage') @FinanceDoc('earnings:manage', { flag: 'FINANCE_SETTLEMENT_ENABLED' })
  @ApiOperation({ summary: 'Generate a draft settlement from a beneficiary\'s available earnings', description: 'No schedule exists (none approved). Earnings already in an active settlement are never included again.' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async generate(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: GenerateSettlementDto) { return this.settlements.generate(p.userId, { kind: b.kind, id: b.beneficiaryId }, rid(req)); }

  @Post('settlements/:id/approve') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('settlements:approve') @RequireRecentAuth() @FinanceDoc('settlements:approve', { stepUp: true })
  @ApiOperation({ summary: 'Approve a settlement (maker-checker: not the person who generated it)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async approve(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string) { return this.settlements.approve(p.userId, id, rid(req)); }

  @Post('settlements/:id/reject') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('settlements:approve') @FinanceDoc('settlements:approve')
  @ApiOperation({ summary: 'Reject a draft settlement (releases its earnings)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async reject(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: FinanceReasonDto) { return this.settlements.reject(p.userId, id, b.reason, rid(req)); }

  @Post('settlements/:id/cancel') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('settlements:approve') @RequireRecentAuth() @FinanceDoc('settlements:approve', { stepUp: true })
  @ApiOperation({ summary: 'Cancel an approved settlement that has no live payout' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async cancel(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: FinanceReasonDto) { return this.settlements.cancel(p.userId, id, b.reason, rid(req)); }

  @Get('payouts') @RateLimit(60, 60) @RequirePermissions('payouts:read') @FinanceDoc('payouts:read')
  @ApiOperation({ summary: 'Payouts' }) @ApiOkResponse({ type: PayoutPage })
  async list(@Query() q: StatusQuery) { return paged(await this.payouts.list(q), q); }

  @Get('payouts/:id') @RateLimit(60, 60) @RequirePermissions('payouts:read') @FinanceDoc('payouts:read')
  @ApiOperation({ summary: 'Payout with its status history' }) @ApiOkResponse({ type: PayoutDto })
  async detail(@Param('id', ParseUUIDPipe) id: string) { return this.payouts.detail(id); }

  @Post('payouts') @RateLimit(10, 60) @RequirePermissions('payouts:request') @FinanceDoc('payouts:request')
  @ApiOperation({ summary: 'Create a payout for an approved settlement (reserves the funds)' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async create(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: CreatePayoutDto) { return this.payouts.create(p.userId, b, { requestId: rid(req) }); }

  @Post('payouts/:id/review') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('payouts:approve') @FinanceDoc('payouts:approve')
  @ApiOperation({ summary: 'Mark a payout under review (not by its requester)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async review(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string) { return this.payouts.review(p.userId, id, rid(req)); }

  @Post('payouts/:id/approve') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('payouts:approve') @RequireRecentAuth() @FinanceDoc('payouts:approve', { stepUp: true })
  @ApiOperation({ summary: 'Approve a payout (not by its requester; the database also refuses it)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async approvePayout(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string) { return this.payouts.approve(p.userId, id, rid(req)); }

  @Post('payouts/:id/reject') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('payouts:approve') @FinanceDoc('payouts:approve')
  @ApiOperation({ summary: 'Reject a payout that has not been approved (releases the reservation)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async rejectPayout(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: FinanceReasonDto) { return this.payouts.reject(p.userId, id, b.reason, rid(req)); }

  @Post('payouts/:id/cancel') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('payouts:approve') @FinanceDoc('payouts:approve')
  @ApiOperation({ summary: 'Cancel a payout that has not started processing (releases the reservation)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async cancelPayout(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: FinanceReasonDto) { return this.payouts.cancel(p.userId, id, b.reason, rid(req)); }

  @Post('payouts/:id/submit') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('payouts:process') @RequireRecentAuth() @FinanceDoc('payouts:process', { stepUp: true, flag: 'PAYOUT_PROCESSING_ENABLED' })
  @ApiOperation({ summary: 'Release an approved payout to the processor', description: '422 PAYOUT_PROCESSING_DISABLED / PAYOUT_PROVIDER_UNCONFIGURED by default: nothing is ever sent unless processing is enabled and a provider exists.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async submit(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string) { return this.payouts.submit(p.userId, id, rid(req)); }

  @Post('payouts/:id/reconcile') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('payouts:process') @FinanceDoc('payouts:process', { flag: 'PAYOUT_PROVIDER' })
  @ApiOperation({ summary: 'Ask the provider what happened to an unknown payout (same idempotency key; never re-sends)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async reconcile(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.payouts.reconcileOne(id, p.userId); }

  @Post('payouts/:id/resolve') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('payouts:process') @RequireRecentAuth() @FinanceDoc('payouts:process', { stepUp: true })
  @ApiOperation({ summary: 'Settle an outcome the provider could not confirm (not by the requester)', description: 'Only for processing_unknown / reconciliation_required payouts, after checking the provider\'s own records.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async resolve(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: ResolvePayoutDto) { return this.payouts.resolveManually(p.userId, id, b, rid(req)); }

  @Post('payout-accounts/:id/verify') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('payout_accounts:verify') @RequireRecentAuth() @FinanceDoc('payout_accounts:verify', { stepUp: true })
  @ApiOperation({ summary: 'Verify a payout destination (staff attestation; never its owner)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async verify(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string) { return this.destinations.verify(p.userId, id, rid(req)); }

  @Get('payout-provider') @RateLimit(30, 60) @RequirePermissions('payouts:read') @FinanceDoc('payouts:read')
  @ApiOperation({ summary: 'Payout provider status (safe fields only)', description: 'Provider name, whether it can send, whether processing/worker/reconciliation are enabled. No credential exists or is exposed; there is no live provider.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  status() { return this.providers.status(); }
}
