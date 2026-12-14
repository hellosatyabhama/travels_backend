import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions } from '../../auth/authorization/decorators';
import { CreatePartnerAddressDto, PartnerAddressDto, PartnerAddressListDto, UpdatePartnerAddressDto } from '../dto/partner-address.dto';
import { AdminPartnerAddressesService } from './admin-partner-addresses.service';

/** Platform staff only. Partner self-service is intentionally absent in this release. */
@ApiTags('Admin fleet partners')
@ApiBearerAuth()
@Controller('admin/partners/:partnerId/addresses')
export class AdminPartnerAddressesController {
  constructor(private readonly addresses: AdminPartnerAddressesService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('fleet:read')
  @ApiOperation({ summary: "List a partner's addresses", description: 'Requires fleet:read. Live addresses only, ordered by type, primary first.' })
  @ApiOkResponse({ type: PartnerAddressListDto })
  list(@Param('partnerId', ParseUUIDPipe) partnerId: string) { return this.addresses.list(partnerId); }

  @Post() @HttpCode(201) @RateLimit(30, 60) @RequirePermissions('fleet:manage')
  @ApiOperation({ summary: 'Add a partner address', description: 'Requires fleet:manage. Types registered | operating | billing. isPrimary demotes the current primary of that type in the same transaction. latitude/longitude are an unverified administrator-entered position (both or neither, SRID 4326). A rejected partner answers 409 PARTNER_REJECTED.' })
  @ApiCreatedResponse({ type: PartnerAddressDto })
  create(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) partnerId: string, @Body() dto: CreatePartnerAddressDto, @ClientCtx() ctx: ClientContext) { return this.addresses.create(p, partnerId, dto, ctx); }

  @Patch(':addressId') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('fleet:manage')
  @ApiOperation({ summary: 'Update a partner address', description: 'Requires fleet:manage. Partial; the address type is immutable. An address id that belongs to another partner answers 404.' })
  @ApiOkResponse({ type: PartnerAddressDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) partnerId: string, @Param('addressId', ParseUUIDPipe) addressId: string, @Body() dto: UpdatePartnerAddressDto, @ClientCtx() ctx: ClientContext) { return this.addresses.update(p, partnerId, addressId, dto, ctx); }

  @Delete(':addressId') @HttpCode(204) @RateLimit(30, 60) @RequirePermissions('fleet:manage')
  @ApiOperation({ summary: 'Remove a partner address', description: 'Requires fleet:manage. Soft delete: history and audit are kept. Removing the primary leaves its type without a primary.' })
  @ApiNoContentResponse()
  remove(@CurrentUser() p: AuthPrincipal, @Param('partnerId', ParseUUIDPipe) partnerId: string, @Param('addressId', ParseUUIDPipe) addressId: string, @ClientCtx() ctx: ClientContext) { return this.addresses.remove(p, partnerId, addressId, ctx); }
}
