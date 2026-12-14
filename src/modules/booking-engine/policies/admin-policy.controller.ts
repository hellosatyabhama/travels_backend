import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { PagedDto } from '../../commercial/common';
import { CreatePolicyDefinitionDto, CreatePolicyVersionDto, PolicyDefinitionDto, PolicyQuery, PolicyVersionDto, RetirePolicyVersionDto, UpdatePolicyVersionDto } from './policy.dto';
import { PolicyAdminService } from './policy-admin.service';

const PolicyPage = PagedDto(PolicyDefinitionDto, 'PolicyDefinitionPage');

/**
 * Cancellation and rescheduling policies. `policies:read` to view, `policies:manage` to draft, `policies:publish` to publish or retire
 * (both need a recent authentication). A published version is immutable: change terms by drafting a new version. Amounts are integers in
 * paise; percentages are basis points (10000 = 100%).
 */
@ApiTags('Admin: cancellation and rescheduling policies')
@ApiBearerAuth()
@Controller('admin/policies')
export class AdminPolicyController {
  constructor(private readonly svc: PolicyAdminService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('policies:read') @ApiOperation({ summary: 'List policies' }) @ApiOkResponse({ type: PolicyPage })
  list(@Query() q: PolicyQuery) { return this.svc.list(q); }
  @Post() @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('policies:manage') @ApiOperation({ summary: 'Create a policy (a family of versions)' }) @ApiCreatedResponse({ type: PolicyDefinitionDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreatePolicyDefinitionDto, @ClientCtx() ctx: ClientContext) { return this.svc.createDefinition(p, dto, ctx); }

  @Get('versions/:versionId') @RateLimit(60, 60) @RequirePermissions('policies:read') @ApiOperation({ summary: 'One policy version with its tiers (any status)' }) @ApiOkResponse({ type: PolicyVersionDto })
  version(@Param('versionId', ParseUUIDPipe) id: string) { return this.svc.getVersion(id); }
  @Patch('versions/:versionId') @RateLimit(30, 60) @RequirePermissions('policies:manage') @ApiOperation({ summary: 'Edit a DRAFT version (dates, text, replace tiers)' }) @ApiOkResponse({ type: PolicyVersionDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('versionId', ParseUUIDPipe) id: string, @Body() dto: UpdatePolicyVersionDto, @ClientCtx() ctx: ClientContext) { return this.svc.updateDraft(p, id, dto, ctx); }
  @Post('versions/:versionId/publish') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('policies:publish') @RequireRecentAuth() @ApiOperation({ summary: 'Publish a draft', description: 'Requires full tier coverage from 0 hours with an open-ended last tier, and no other policy of the same type in force during the period. The version becomes immutable.' }) @ApiOkResponse({ type: PolicyVersionDto })
  publish(@CurrentUser() p: AuthPrincipal, @Param('versionId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.svc.publish(p, id, ctx); }
  @Post('versions/:versionId/retire') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('policies:publish') @RequireRecentAuth() @ApiOperation({ summary: 'Retire a published version, or end-date it in the future', description: 'Existing quotations and bookings keep the version they reference. With no active policy, new quotations are refused (fail closed).' }) @ApiOkResponse({ type: PolicyVersionDto })
  retire(@CurrentUser() p: AuthPrincipal, @Param('versionId', ParseUUIDPipe) id: string, @Body() dto: RetirePolicyVersionDto, @ClientCtx() ctx: ClientContext) { return this.svc.retire(p, id, dto, ctx); }

  @Get(':id') @RateLimit(60, 60) @RequirePermissions('policies:read') @ApiOperation({ summary: 'A policy with all its versions, newest first (history included)' }) @ApiOkResponse({ type: PolicyDefinitionDto })
  one(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getDefinition(id); }
  @Post(':id/versions') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('policies:manage') @ApiOperation({ summary: 'Draft a new version' }) @ApiCreatedResponse({ type: PolicyVersionDto })
  createVersion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreatePolicyVersionDto, @ClientCtx() ctx: ClientContext) { return this.svc.createVersion(p, id, dto, ctx); }
}
