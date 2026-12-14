import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { CreatePartnerDto, PartnerDetailDto, PartnerListDto, PartnerQueryDto, PartnerStatusActionDto, PartnerStatusResultDto, UpdatePartnerDto } from '../dto/partner.dto';
import { AdminPartnersService } from './admin-partners.service';

const STATUS_DOC = 'Requires fleet:approve and recent step-up. A reason (5-500 chars) is mandatory except for approve and activate. Illegal moves answer 409 PARTNER_INVALID_TRANSITION and name the allowed actions in the message (the detail view lists them too). Nothing is cancelled or reassigned automatically.';

/** Platform staff only. Partner self-service is intentionally absent in this release. */
@ApiTags('Admin fleet partners')
@ApiBearerAuth()
@Controller('admin/partners')
export class AdminPartnersController {
  constructor(private readonly partners: AdminPartnersService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('fleet:read')
  @ApiOperation({ summary: 'Search fleet partners', description: 'Requires fleet:read. Contact data is masked and PAN is never returned in full. Filters: q (name contains / GSTIN prefix), partnerType, approvalStatus, operationalStatus, createdFrom/createdTo. sortBy createdAt|legalName|approvalStatus|operationalStatus with a stable id tie-breaker. limit 1-100 (default 20).' })
  @ApiOkResponse({ type: PartnerListDto })
  list(@Query() q: PartnerQueryDto) { return this.partners.list(q); }

  @Post() @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('fleet:manage')
  @ApiOperation({ summary: 'Create a fleet partner', description: 'Requires fleet:manage. Created as pending / inactive; status, approver, self-service and PAN cannot be supplied. A duplicate live GSTIN answers 409 PARTNER_GSTIN_IN_USE.' })
  @ApiCreatedResponse({ type: PartnerDetailDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreatePartnerDto, @ClientCtx() ctx: ClientContext) { return this.partners.create(p, dto, ctx); }

  @Get(':partnerId') @RateLimit(120, 60) @RequirePermissions('fleet:read')
  @ApiOperation({ summary: 'Fleet partner detail', description: 'Requires fleet:read. Returns full contact data and writes a fleet.partner.viewed audit event. PAN stays masked.' })
  @ApiOkResponse({ type: PartnerDetailDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.partners.get(p, id, ctx); }

  @Patch(':partnerId') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('fleet:manage')
  @ApiOperation({ summary: 'Update a fleet partner', description: 'Requires fleet:manage. Partial update of legalName, tradeName, gstin, contactName, contactEmail, contactPhone (null clears optional fields). Type, status and approval are not editable here. An update that changes nothing is a no-op.' })
  @ApiOkResponse({ type: PartnerDetailDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) id: string, @Body() dto: UpdatePartnerDto, @ClientCtx() ctx: ClientContext) { return this.partners.update(p, id, dto, ctx); }

  @Post(':partnerId/approve') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('fleet:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Approve a pending partner', description: `pending -> approved (stays operationally inactive). ${STATUS_DOC}` })
  @ApiOkResponse({ type: PartnerStatusResultDto })
  approve(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) id: string, @Body() dto: PartnerStatusActionDto, @ClientCtx() ctx: ClientContext) { return this.partners.act(p, id, 'approve', dto.reason, ctx); }

  @Post(':partnerId/reject') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('fleet:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Reject a pending partner', description: `pending -> rejected. ${STATUS_DOC}` })
  @ApiOkResponse({ type: PartnerStatusResultDto })
  reject(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) id: string, @Body() dto: PartnerStatusActionDto, @ClientCtx() ctx: ClientContext) { return this.partners.act(p, id, 'reject', dto.reason, ctx); }

  @Post(':partnerId/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('fleet:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Activate an approved partner operationally', description: `approved + inactive -> active. ${STATUS_DOC}` })
  @ApiOkResponse({ type: PartnerStatusResultDto })
  activate(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) id: string, @Body() dto: PartnerStatusActionDto, @ClientCtx() ctx: ClientContext) { return this.partners.act(p, id, 'activate', dto.reason, ctx); }

  @Post(':partnerId/deactivate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('fleet:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Deactivate an active partner operationally', description: `approved + active -> inactive. ${STATUS_DOC}` })
  @ApiOkResponse({ type: PartnerStatusResultDto })
  deactivate(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) id: string, @Body() dto: PartnerStatusActionDto, @ClientCtx() ctx: ClientContext) { return this.partners.act(p, id, 'deactivate', dto.reason, ctx); }

  @Post(':partnerId/suspend') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('fleet:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Suspend an approved partner', description: `approved -> suspended (operational status also suspended). ${STATUS_DOC}` })
  @ApiOkResponse({ type: PartnerStatusResultDto })
  suspend(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) id: string, @Body() dto: PartnerStatusActionDto, @ClientCtx() ctx: ClientContext) { return this.partners.act(p, id, 'suspend', dto.reason, ctx); }

  @Post(':partnerId/reinstate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('fleet:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Reinstate a suspended partner', description: `suspended -> approved (operationally inactive; activate again explicitly). ${STATUS_DOC}` })
  @ApiOkResponse({ type: PartnerStatusResultDto })
  reinstate(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) id: string, @Body() dto: PartnerStatusActionDto, @ClientCtx() ctx: ClientContext) { return this.partners.act(p, id, 'reinstate', dto.reason, ctx); }
}
