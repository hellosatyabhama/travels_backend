// @db-gen:manual
import { FinanceMoney } from '../finance/money-response.interceptor';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { FinanceDoc, rid, FinanceObject } from '../finance/finance-http';
import { BillingService } from './billing.service';
import { CreateSupplierProfileDto, CreateTaxPolicyDto } from './dto/billing.dto';

/** Versioned tax presentation policy and the supplier (platform) billing profile. No tax rate, registration number or classification is built in: finance enters them. */
@ApiTags('Billing - policies')
@ApiBearerAuth()
@FinanceMoney()
@Controller('admin/finance')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('supplier-profiles') @RateLimit(30, 60) @RequirePermissions('finance:manage_policies') @FinanceDoc('finance:manage_policies')
  @ApiOperation({ summary: 'Supplier (platform) billing profiles' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async suppliers() { return this.billing.listSupplierProfiles(); }

  @Post('supplier-profiles') @RateLimit(10, 60) @RequirePermissions('finance:manage_policies') @RequireRecentAuth() @FinanceDoc('finance:manage_policies', { stepUp: true })
  @ApiOperation({ summary: 'Create a supplier billing profile', description: 'Legal name, registration and address are entered by finance (D-FIN-01/02); nothing is seeded.' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async createSupplier(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: CreateSupplierProfileDto) { return this.billing.createSupplierProfile(p.userId, b, rid(req)); }

  @Get('tax-policies') @RateLimit(30, 60) @RequirePermissions('finance:manage_policies') @FinanceDoc('finance:manage_policies')
  @ApiOperation({ summary: 'Tax policy versions' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async taxPolicies() { return this.billing.listTaxPolicies(); }

  @Post('tax-policies') @RateLimit(10, 60) @RequirePermissions('finance:manage_policies') @FinanceDoc('finance:manage_policies')
  @ApiOperation({ summary: 'Create a draft tax policy version', description: 'Describes how the booking\'s frozen tax is split into components and rounded. It holds no rate that is applied by itself.' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async createTaxPolicy(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: CreateTaxPolicyDto) { return this.billing.createTaxPolicy(p.userId, b, rid(req)); }

  @Post('tax-policies/:id/publish') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('finance:manage_policies') @RequireRecentAuth() @FinanceDoc('finance:manage_policies', { stepUp: true })
  @ApiOperation({ summary: 'Publish a tax policy version (immutable afterwards; overlapping published periods are refused)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async publishTaxPolicy(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string) { return this.billing.publishTaxPolicy(p.userId, id, rid(req)); }
}
