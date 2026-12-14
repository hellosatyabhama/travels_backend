import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { LicenceRulesService } from './licence-rules.service';
import { CreateLicenceRuleDto, LicenceRuleDto, LicenceRuleListDto, RetireLicenceRuleDto } from './driver-vehicle.dto';

@ApiTags('Admin licence rules')
@ApiBearerAuth()
@Controller('admin/licence-class-rules')
export class LicenceRulesController {
  constructor(private readonly svc: LicenceRulesService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('drivers:read')
  @ApiOperation({ summary: 'Licence class to vehicle class rules', description: 'Requires drivers:read. No rule is built in or seeded: compatibility exists only where the business has approved a rule.' })
  @ApiOkResponse({ type: LicenceRuleListDto })
  list() { return this.svc.list(); }

  @Post() @RateLimit(30, 60) @RequirePermissions('drivers:manage') @RequireRecentAuth()
  @ApiOperation({ summary: 'Create a draft rule', description: 'Requires drivers:manage and recent step-up. A draft has no effect until activated.' })
  @ApiCreatedResponse({ type: LicenceRuleDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateLicenceRuleDto, @ClientCtx() ctx: ClientContext) { return this.svc.create(p, dto, ctx); }

  @Post(':id/activate') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('drivers:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Approve and activate a rule', description: 'Requires drivers:approve and recent step-up. 409 LICENCE_RULE_OVERLAP when another active rule already covers part of the period (ambiguity is refused).' })
  @ApiOkResponse({ type: LicenceRuleDto })
  activate(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.svc.activate(p, id, ctx); }

  @Post(':id/retire') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('drivers:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Retire a rule', description: 'Requires drivers:approve, a reason and recent step-up. Existing assignments are untouched; new pairings that depended on the rule are refused.' })
  @ApiOkResponse({ type: LicenceRuleDto })
  retire(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RetireLicenceRuleDto, @ClientCtx() ctx: ClientContext) { return this.svc.retire(p, id, dto.reason, ctx); }
}
