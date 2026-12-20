import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { PagedDto } from '../common';
import { AdminQuoteQuery } from '../customer/customer.dto';
import { CustomerCommercialService } from '../customer/customer.service';
import { CreatePromotionDto, PromotionDto, PromotionQuery, UpdatePromotionDto } from '../promotions/promotion.dto';
import { PromotionAdminService } from '../promotions/promotion-admin.service';
import { CreateTariffPlanDto, CreateTariffVersionDto, CreateTaxRateDto, TariffPlanDto, TariffPlanQuery, TariffReasonDto, TariffVersionDto, TaxRateDto, TaxRateQuery, UpdateTariffPlanDto, UpdateTariffVersionDto } from '../tariffs/tariff.dto';
import { TariffAdminService } from '../tariffs/tariff-admin.service';
import { ApiProperty } from '@nestjs/swagger';

const TariffPlanPage = PagedDto(TariffPlanDto, 'TariffPlanPage');
const TaxRatePage = PagedDto(TaxRateDto, 'TaxRatePage');
const PromotionPage = PagedDto(PromotionDto, 'PromotionPage');
class AdminQuoteSummaryDto {
  @ApiProperty() id: string; @ApiProperty() status: string; @ApiProperty() createdAt: string; @ApiProperty() expiresAt: string; @ApiProperty() pickupAt: string;
  @ApiProperty({ description: 'Paise.' }) totalMinor: number; @ApiProperty() currency: string; @ApiProperty() serviceTypeId: string; @ApiProperty() vehicleCategoryId: string;
}
const AdminQuotePage = PagedDto(AdminQuoteSummaryDto, 'AdminQuotePage');
class AdminQuoteDto {
  @ApiProperty() id: string; @ApiProperty() status: string; @ApiProperty() customerId: string; @ApiProperty() tariffVersionId: string; @ApiProperty() cancellationPolicyVersionId: string;
  @ApiProperty({ type: 'object', additionalProperties: true, description: 'The immutable pricing snapshot (free-form JSON, versioned by its hash): tariff version and hash, tax treatment, promotion, policies, legs and every fare line.' }) pricingSnapshot: Record<string, unknown>;
  @ApiProperty({ description: 'Paise.' }) totalMinor: number; @ApiProperty() priceHash: string; @ApiProperty() expiresAt: string;
}

/**
 * Commercial pricing configuration. Tariffs: `tariffs:read` / `tariffs:manage` / `tariffs:publish` (publishing, retiring and activating
 * also require a recent authentication). Tax rates: `taxes:manage`. Promotions: `promotions:manage`. Quotations (read only): `quotes:read`.
 * Amounts are integers in paise. Customers and drivers hold none of these permissions.
 */
@ApiTags('Admin: pricing')
@ApiBearerAuth()
@Controller('admin')
export class AdminPricingController {
  constructor(private readonly tariffs: TariffAdminService, private readonly promos: PromotionAdminService, private readonly quotes: CustomerCommercialService) {}

  /* ---- tariff plans */
  @Get('tariff-plans') @RateLimit(60, 60) @RequirePermissions('tariffs:read') @ApiOperation({ summary: 'List tariff plans' }) @ApiOkResponse({ type: TariffPlanPage })
  listPlans(@Query() q: TariffPlanQuery) { return this.tariffs.listPlans(q); }
  @Get('tariff-plans/:id') @RateLimit(60, 60) @RequirePermissions('tariffs:read') @ApiOperation({ summary: 'Get a tariff plan' }) @ApiOkResponse({ type: TariffPlanDto })
  getPlan(@Param('id', ParseUUIDPipe) id: string) { return this.tariffs.getPlan(id); }
  @Post('tariff-plans') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('tariffs:manage') @ApiOperation({ summary: 'Create a tariff plan (draft)', description: 'A plan is the applicability envelope (service type, optional area, category, route, package). Prices live in its versions.' }) @ApiCreatedResponse({ type: TariffPlanDto })
  createPlan(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateTariffPlanDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.createPlan(p, dto, ctx); }
  @Patch('tariff-plans/:id') @RateLimit(30, 60) @RequirePermissions('tariffs:manage') @ApiOperation({ summary: 'Update a tariff plan (name; priority on a draft)' }) @ApiOkResponse({ type: TariffPlanDto })
  updatePlan(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTariffPlanDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.updatePlan(p, id, dto, ctx); }
  @Post('tariff-plans/:id/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('tariffs:publish') @RequireRecentAuth() @ApiOperation({ summary: 'Activate a tariff plan', description: 'Needs a published version. Refused when another active plan has exactly the same applicability.' }) @ApiOkResponse({ type: TariffPlanDto })
  activatePlan(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.setPlanStatus(p, id, 'active', b.reason, ctx); }
  @Post('tariff-plans/:id/archive') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('tariffs:publish') @RequireRecentAuth() @ApiOperation({ summary: 'Archive a tariff plan', description: 'Stops new quotations from using it. Quotations already issued stay valid until they expire.' }) @ApiOkResponse({ type: TariffPlanDto })
  archivePlan(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.setPlanStatus(p, id, 'archived', b.reason, ctx); }

  /* ---- tariff versions */
  @Get('tariff-plans/:id/versions') @RateLimit(60, 60) @RequirePermissions('tariffs:read') @ApiOperation({ summary: 'List the versions of a tariff plan (history, newest first)' }) @ApiOkResponse({ type: [TariffVersionDto] })
  listVersions(@Param('id', ParseUUIDPipe) id: string) { return this.tariffs.listVersions(id); }
  @Post('tariff-plans/:id/versions') @HttpCode(201) @RateLimit(30, 60) @RequirePermissions('tariffs:manage') @ApiOperation({ summary: 'Create a draft tariff version', description: 'All amounts are integers in paise.' }) @ApiCreatedResponse({ type: TariffVersionDto })
  createVersion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateTariffVersionDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.createVersion(p, id, dto, ctx); }
  @Get('tariff-versions/:id') @RateLimit(60, 60) @RequirePermissions('tariffs:read') @ApiOperation({ summary: 'Get a tariff version' }) @ApiOkResponse({ type: TariffVersionDto })
  getVersion(@Param('id', ParseUUIDPipe) id: string) { return this.tariffs.getVersion(id); }
  @Patch('tariff-versions/:id') @RateLimit(30, 60) @RequirePermissions('tariffs:manage') @ApiOperation({ summary: 'Edit a DRAFT tariff version', description: 'A published version is immutable: create a new version instead.' }) @ApiOkResponse({ type: TariffVersionDto })
  updateVersion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTariffVersionDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.updateVersion(p, id, dto, ctx); }
  @Post('tariff-versions/:id/publish') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('tariffs:publish') @RequireRecentAuth() @ApiOperation({ summary: 'Publish a tariff version', description: 'Validates the version, freezes it and records its SHA-256 content hash. Overlapping published periods of one plan are refused.' }) @ApiOkResponse({ type: TariffVersionDto })
  publishVersion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.publishVersion(p, id, b.reason, ctx); }
  @Post('tariff-versions/:id/retire') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('tariffs:publish') @RequireRecentAuth() @ApiOperation({ summary: 'Retire a published tariff version', description: 'New quotations stop using it. Quotations already issued stay valid until they expire.' }) @ApiOkResponse({ type: TariffVersionDto })
  retireVersion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.retireVersion(p, id, b.reason, ctx); }

  /* ---- tax rates */
  @Get('tax-rates') @RateLimit(60, 60) @RequirePermissions('tariffs:read') @ApiOperation({ summary: 'List tax rates' }) @ApiOkResponse({ type: TaxRatePage })
  listTaxRates(@Query() q: TaxRateQuery) { return this.tariffs.listTaxRates(q); }
  @Post('tax-rates') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('taxes:manage') @ApiOperation({ summary: 'Create a tax rate (draft)', description: 'The platform ships no rate. Quotations use rates only when PRICING_TAX_MODE=exclusive.' }) @ApiCreatedResponse({ type: TaxRateDto })
  createTaxRate(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateTaxRateDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.createTaxRate(p, dto, ctx); }
  @Post('tax-rates/:id/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('taxes:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Activate a tax rate' }) @ApiOkResponse({ type: TaxRateDto })
  activateTaxRate(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.setTaxRateStatus(p, id, 'active', b.reason, ctx); }
  @Post('tax-rates/:id/retire') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('taxes:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Retire a tax rate' }) @ApiOkResponse({ type: TaxRateDto })
  retireTaxRate(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.tariffs.setTaxRateStatus(p, id, 'retired', b.reason, ctx); }

  /* ---- promotions */
  @Get('promotions') @RateLimit(60, 60) @RequirePermissions('promotions:manage') @ApiOperation({ summary: 'List promotions' }) @ApiOkResponse({ type: PromotionPage })
  listPromotions(@Query() q: PromotionQuery) { return this.promos.list(q); }
  @Get('promotions/:id') @RateLimit(60, 60) @RequirePermissions('promotions:manage') @ApiOperation({ summary: 'Get a promotion with its rules' }) @ApiOkResponse({ type: PromotionDto })
  getPromotion(@Param('id', ParseUUIDPipe) id: string) { return this.promos.get(id); }
  @Post('promotions') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('promotions:manage') @ApiOperation({ summary: 'Create a promotion (draft)', description: 'A quotation validates a promotion but never redeems it; redemption belongs to the booking phase.' }) @ApiCreatedResponse({ type: PromotionDto })
  createPromotion(@CurrentUser() p: AuthPrincipal, @Body() dto: CreatePromotionDto, @ClientCtx() ctx: ClientContext) { return this.promos.create(p, dto, ctx); }
  @Patch('promotions/:id') @RateLimit(30, 60) @RequirePermissions('promotions:manage') @ApiOperation({ summary: 'Update a promotion (values and scope on a draft; name, description and validUntil afterwards)' }) @ApiOkResponse({ type: PromotionDto })
  updatePromotion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePromotionDto, @ClientCtx() ctx: ClientContext) { return this.promos.update(p, id, dto, ctx); }
  @Post('promotions/:id/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('promotions:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Activate or resume a promotion' }) @ApiOkResponse({ type: PromotionDto })
  activatePromotion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.promos.setStatus(p, id, 'active', b.reason, ctx); }
  @Post('promotions/:id/pause') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('promotions:manage') @ApiOperation({ summary: 'Pause a promotion' }) @ApiOkResponse({ type: PromotionDto })
  pausePromotion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.promos.setStatus(p, id, 'paused', b.reason, ctx); }
  @Post('promotions/:id/expire') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('promotions:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Expire a promotion (terminal)' }) @ApiOkResponse({ type: PromotionDto })
  expirePromotion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: TariffReasonDto, @ClientCtx() ctx: ClientContext) { return this.promos.setStatus(p, id, 'expired', b.reason, ctx); }

  /* ---- quotations (read only) */
  @Get('quotes') @RateLimit(60, 60) @RequirePermissions('quotes:read') @ApiOperation({ summary: 'List quotations' }) @ApiOkResponse({ type: AdminQuotePage })
  listQuotes(@Query() q: AdminQuoteQuery) { return this.quotes.adminList(q); }
  @Get('quotes/:id') @RateLimit(60, 60) @RequirePermissions('quotes:read') @ApiOperation({ summary: 'Get a quotation with its pricing snapshot' }) @ApiOkResponse({ type: AdminQuoteDto })
  getQuote(@Param('id', ParseUUIDPipe) id: string) { return this.quotes.adminGet(id); }
}
