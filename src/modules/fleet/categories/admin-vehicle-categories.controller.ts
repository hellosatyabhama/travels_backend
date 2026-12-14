import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { CategoryDetailDto, CategoryListDto, CategoryQueryDto, CategoryStatusActionDto, CategoryStatusResultDto, CreateCategoryDto, OperatingEligibilityDto, UpdateCategoryDto } from '../dto/category.dto';
import { AdminVehicleCategoriesService } from './admin-vehicle-categories.service';

/** Platform staff only. The public read-only catalogue belongs to Phase 12 and is deliberately not exposed here. */
@ApiTags('Admin vehicle categories')
@ApiBearerAuth()
@Controller('admin/vehicle-categories')
export class AdminVehicleCategoriesController {
  constructor(private readonly categories: AdminVehicleCategoriesService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('catalogue:read')
  @ApiOperation({ summary: 'Search vehicle categories', description: 'Requires catalogue:read. Filters: q (name/code contains), status, vehicleClass, minSeats/maxSeats (on the maximum passenger capacity), acAvailable. sortBy displayOrder (default) | name | code | passengerCapacity | rankOrder | status | createdAt with a stable id tie-breaker. limit 1-100 (default 20). Draft and inactive categories are included: this is the administrative view.' })
  @ApiOkResponse({ type: CategoryListDto })
  list(@Query() q: CategoryQueryDto) { return this.categories.list(q); }

  @Post() @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('vehicle_categories:manage')
  @ApiOperation({ summary: 'Create a vehicle category', description: 'Requires vehicle_categories:manage. Always created as draft; status cannot be supplied. Capacity counts passengers only (driver or rider excluded), 1-16, minPassengerCapacity <= passengerCapacity. Duplicate code answers 409 CATEGORY_CODE_IN_USE. Optional features (max 30).' })
  @ApiCreatedResponse({ type: CategoryDetailDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateCategoryDto, @ClientCtx() ctx: ClientContext) { return this.categories.create(p, dto, ctx); }

  @Get(':categoryId') @RateLimit(120, 60) @RequirePermissions('catalogue:read')
  @ApiOperation({ summary: 'Vehicle category detail', description: 'Requires catalogue:read. Includes features, reference counts (vehicles, tariff plans, packages, bookings), the reasons activation would currently be refused (incomplete) and the allowed actions.' })
  @ApiOkResponse({ type: CategoryDetailDto })
  get(@Param('categoryId', ParseUUIDPipe) id: string) { return this.categories.get(id); }

  @Patch(':categoryId') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('vehicle_categories:manage')
  @ApiOperation({ summary: 'Update a vehicle category', description: 'Requires vehicle_categories:manage. Partial update; code and status are not editable (use activate/deactivate). features, when sent, replaces the list. A capacity change that would leave a registered vehicle outside the range answers 409 CATEGORY_CAPACITY_CONFLICT; an active category must stay complete (422 CATEGORY_INCOMPLETE). An update that changes nothing is a no-op.' })
  @ApiOkResponse({ type: CategoryDetailDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('categoryId', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto, @ClientCtx() ctx: ClientContext) { return this.categories.update(p, id, dto, ctx); }

  @Post(':categoryId/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('vehicle_categories:manage') @RequireRecentAuth()
  @ApiOperation({ summary: 'Activate a category', description: 'Requires vehicle_categories:manage and recent step-up. draft|inactive -> active. Refused with 422 CATEGORY_INCOMPLETE until a specific vehicle class is set (zero luggage and no air conditioning are allowed). Active categories can be used for NEW vehicles, searches and bookings.' })
  @ApiOkResponse({ type: CategoryStatusResultDto })
  activate(@CurrentUser() p: AuthPrincipal, @Param('categoryId', ParseUUIDPipe) id: string, @Body() dto: CategoryStatusActionDto, @ClientCtx() ctx: ClientContext) { return this.categories.act(p, id, 'activate', dto.reason, ctx); }

  @Post(':categoryId/operating-eligibility') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('vehicle_categories:manage') @RequireRecentAuth()
  @ApiOperation({ summary: 'Record commercial operating eligibility', description: 'Requires vehicle_categories:manage, recent step-up and a reason. Separate from activation: `compliance_pending` categories (two-wheelers by default) can have vehicles and drivers prepared but are not offered to customers or used for new assignments until set to `eligible`. Records that jurisdiction-specific compliance was verified; the platform asserts no statute. Never changes status, vehicles or bookings.' })
  @ApiOkResponse({ type: CategoryDetailDto })
  setOperatingEligibility(@CurrentUser() p: AuthPrincipal, @Param('categoryId', ParseUUIDPipe) id: string, @Body() dto: OperatingEligibilityDto, @ClientCtx() ctx: ClientContext) { return this.categories.setOperatingEligibility(p, id, dto.operatingEligibility, dto.reason, ctx); }

  @Post(':categoryId/deactivate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('vehicle_categories:manage') @RequireRecentAuth()
  @ApiOperation({ summary: 'Deactivate a category', description: 'Requires vehicle_categories:manage, recent step-up and a reason (5-500 chars). draft|active -> inactive. Existing vehicles, bookings, tariffs and history are untouched and stay readable; the category is only withheld from NEW registrations, searches and bookings.' })
  @ApiOkResponse({ type: CategoryStatusResultDto })
  deactivate(@CurrentUser() p: AuthPrincipal, @Param('categoryId', ParseUUIDPipe) id: string, @Body() dto: CategoryStatusActionDto, @ClientCtx() ctx: ClientContext) { return this.categories.act(p, id, 'deactivate', dto.reason, ctx); }
}
