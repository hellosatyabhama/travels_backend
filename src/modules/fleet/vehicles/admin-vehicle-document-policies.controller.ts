import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { CreateDocumentPolicyDto, DocumentPolicyDto, DocumentPolicyListDto, PolicyQueryDto, PolicyReasonDto, UpdateDocumentPolicyDto } from '../dto/vehicle-document-policy.dto';
import { AdminVehicleDocumentPoliciesService } from './admin-vehicle-document-policies.service';

/** Platform staff only. No policy is seeded: until one is approved the document type flags apply (see vehicle-compliance.md). */
@ApiTags('Admin vehicle document policies')
@ApiBearerAuth()
@Controller('admin/vehicle-document-policies')
export class AdminVehicleDocumentPoliciesController {
  constructor(private readonly policies: AdminVehicleDocumentPoliciesService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('fleet:read')
  @ApiOperation({ summary: 'List document requirement policies', description: 'Requires fleet:read. Filters: documentTypeCode, status, vehicleClass.' })
  @ApiOkResponse({ type: DocumentPolicyListDto })
  list(@Query() q: PolicyQueryDto) { return this.policies.list(q); }

  @Get(':policyId') @RateLimit(120, 60) @RequirePermissions('fleet:read')
  @ApiOperation({ summary: 'Policy detail', description: 'Requires fleet:read.' })
  @ApiOkResponse({ type: DocumentPolicyDto })
  get(@Param('policyId', ParseUUIDPipe) id: string) { return this.policies.get(id); }

  @Post() @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('fleet:manage')
  @ApiOperation({ summary: 'Create a draft policy', description: 'Requires fleet:manage. Always a DRAFT: it has no effect until approved. Scope = document type + optional vehicle class, category, state and city (omitted = any). requirement is required | optional. When several active policies match a vehicle the most specific wins (category, then class, then city, then state); identical scopes cannot overlap in time.' })
  @ApiCreatedResponse({ type: DocumentPolicyDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateDocumentPolicyDto, @ClientCtx() ctx: ClientContext) { return this.policies.create(p, dto, ctx); }

  @Patch(':policyId') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('fleet:manage')
  @ApiOperation({ summary: 'Edit a draft policy', description: 'Requires fleet:manage. Draft only; the scope is immutable.' })
  @ApiOkResponse({ type: DocumentPolicyDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('policyId', ParseUUIDPipe) id: string, @Body() dto: UpdateDocumentPolicyDto, @ClientCtx() ctx: ClientContext) { return this.policies.update(p, id, dto, ctx); }

  @Post(':policyId/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('fleet:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Approve (activate) a policy', description: 'Requires fleet:approve, recent step-up and a reason. draft -> active; records the approver. 409 when an active policy of the same scope overlaps in time. Takes effect at the next compliance evaluation; existing bookings and assignments are never cancelled.' })
  @ApiOkResponse({ type: DocumentPolicyDto })
  activate(@CurrentUser() p: AuthPrincipal, @Param('policyId', ParseUUIDPipe) id: string, @Body() dto: PolicyReasonDto, @ClientCtx() ctx: ClientContext) { return this.policies.activate(p, id, dto.reason, ctx); }

  @Post(':policyId/retire') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('fleet:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Retire a policy', description: 'Requires fleet:approve, recent step-up and a reason. Terminal. The baseline (or a less specific policy) applies again.' })
  @ApiOkResponse({ type: DocumentPolicyDto })
  retire(@CurrentUser() p: AuthPrincipal, @Param('policyId', ParseUUIDPipe) id: string, @Body() dto: PolicyReasonDto, @ClientCtx() ctx: ClientContext) { return this.policies.retire(p, id, dto.reason, ctx); }
}
