import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { AdminCustomerDetailDto, AdminCustomerListDto, AdminCustomerQueryDto, AdminStatusDto, AdminStatusResultDto } from '../dto/customer.dto';
import { CustomerLifecycleService } from '../self/customer-lifecycle.service';
import { AdminCustomersService } from './admin-customers.service';

/** Staff access. Granular permissions (customers:read / customers:update); staff always carry MFA. Never exposes credentials or roles. */
@ApiTags('Admin customers')
@ApiBearerAuth()
@Controller('admin/customers')
export class AdminCustomersController {
  constructor(private readonly admin: AdminCustomersService, private readonly lifecycle: CustomerLifecycleService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('customers:read')
  @ApiOperation({ summary: 'Search customers', description: 'Requires customers:read. Contact data is masked. Filters: q (name 3+ chars contains / email prefix / mobile exact), status, emailVerified, mobileVerified, createdFrom/createdTo. sortBy createdAt|displayName|status|lastLoginAt with a stable id tie-breaker. limit 1-100 (default 20).' })
  @ApiOkResponse({ type: AdminCustomerListDto })
  list(@Query() q: AdminCustomerQueryDto) { return this.admin.list(q); }

  @Get(':customerId') @RateLimit(120, 60) @RequirePermissions('customers:read')
  @ApiOperation({ summary: 'Customer detail', description: 'Requires customers:read. Shows full contact data and writes a customer.viewed audit event.' })
  @ApiOkResponse({ type: AdminCustomerDetailDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('customerId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.admin.get(p, id, ctx); }

  @Patch(':customerId/status') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('customers:update') @RequireRecentAuth()
  @ApiOperation({ summary: 'Change a customer account status', description: 'Requires customers:update and recent step-up. Allowed: active->suspended|disabled, suspended->active|disabled, disabled->active. A reason (5-500 chars) is mandatory. Suspension/deactivation revokes all sessions. Never changes contact verification or roles.' })
  @ApiOkResponse({ type: AdminStatusResultDto })
  setStatus(@CurrentUser() p: AuthPrincipal, @Param('customerId', ParseUUIDPipe) id: string, @Body() dto: AdminStatusDto, @ClientCtx() ctx: ClientContext) {
    return this.lifecycle.adminSetStatus(p, id, dto.status, dto.reason, ctx);
  }
}
