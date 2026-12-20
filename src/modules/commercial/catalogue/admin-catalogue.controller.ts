import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiProperty, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { PagedDto } from '../common';
import { CatalogueAdminService } from './catalogue-admin.service';
import {
  CityQuery, CreateCityDto, CreatePackageDto, CreatePlaceDto, CreateRouteDto, CreateServiceAreaDto, CreateServiceTypeDto, CreateStateDto, PackageDto, PackageQuery, PlaceDto, PlaceQuery,
  RouteDto, RouteQuery, ServiceAreaDto, ServiceAreaQuery, ServiceTypeDto, ServiceTypeQuery, SetActiveDto, StateQuery, StatusReasonDto, UpdatePackageDto, UpdatePlaceDto, UpdateRouteDto,
  UpdateServiceAreaDto, UpdateServiceTypeDto,
} from './catalogue.dto';

const ServiceTypePage = PagedDto(ServiceTypeDto, 'ServiceTypePage');
const ServiceAreaPage = PagedDto(ServiceAreaDto, 'ServiceAreaPage');
const PlacePage = PagedDto(PlaceDto, 'PlacePage');
const RoutePage = PagedDto(RouteDto, 'RoutePage');
const PackagePage = PagedDto(PackageDto, 'PackagePage');
class StateDto {
  @ApiProperty() id: string; @ApiProperty() name: string; @ApiProperty({ type: String, nullable: true }) code: string | null; @ApiProperty({ type: String, nullable: true }) gstStateCode: string | null; @ApiProperty() isActive: boolean;
}
class CityDto {
  @ApiProperty() id: string; @ApiProperty() stateId: string; @ApiProperty() name: string; @ApiProperty() timezone: string; @ApiProperty() isActive: boolean;
  @ApiProperty({ type: Number, nullable: true }) latitude: number | null; @ApiProperty({ type: Number, nullable: true }) longitude: number | null;
}
const StatePage = PagedDto(StateDto, 'StatePage');
const CityPage = PagedDto(CityDto, 'CityPage');

/**
 * Administration of the commercial catalogue. Reads need `catalogue:read`; each write needs the permission of its resource
 * (catalogue:manage, service_areas:manage, places:manage, routes:manage, packages:manage). Activation and deactivation also need a recent
 * authentication (step-up). No endpoint deletes: `inactive` withholds a record from new quotations only.
 */
@ApiTags('Admin: catalogue')
@ApiBearerAuth()
@Controller('admin')
export class AdminCatalogueController {
  constructor(private readonly svc: CatalogueAdminService) {}

  /* ---- service types */
  @Get('service-types') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'List service types' }) @ApiOkResponse({ type: ServiceTypePage })
  listServiceTypes(@Query() q: ServiceTypeQuery) { return this.svc.listServiceTypes(q); }
  @Get('service-types/:id') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'Get a service type' }) @ApiOkResponse({ type: ServiceTypeDto })
  getServiceType(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getServiceType(id); }
  @Post('service-types') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('catalogue:manage') @ApiOperation({ summary: 'Create a service type (starts inactive)', description: 'The code, trip type and billing basis are immutable.' }) @ApiCreatedResponse({ type: ServiceTypeDto })
  createServiceType(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateServiceTypeDto, @ClientCtx() ctx: ClientContext) { return this.svc.createServiceType(p, dto, ctx); }
  @Patch('service-types/:id') @RateLimit(30, 60) @RequirePermissions('catalogue:manage') @ApiOperation({ summary: 'Update a service type (name, description, display order)' }) @ApiOkResponse({ type: ServiceTypeDto })
  updateServiceType(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateServiceTypeDto, @ClientCtx() ctx: ClientContext) { return this.svc.updateServiceType(p, id, dto, ctx); }
  @Post('service-types/:id/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('catalogue:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Activate a service type' }) @ApiOkResponse({ type: ServiceTypeDto })
  activateServiceType(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusReasonDto, @ClientCtx() ctx: ClientContext) { return this.svc.setServiceTypeStatus(p, id, 'active', b.reason, ctx); }
  @Post('service-types/:id/deactivate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('catalogue:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Deactivate a service type', description: 'Withholds it from new quotations. Existing quotations and bookings are untouched.' }) @ApiOkResponse({ type: ServiceTypeDto })
  deactivateServiceType(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusReasonDto, @ClientCtx() ctx: ClientContext) { return this.svc.setServiceTypeStatus(p, id, 'inactive', b.reason, ctx); }

  /* ---- states and cities */
  @Get('states') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'List states' }) @ApiOkResponse({ type: StatePage })
  listStates(@Query() q: StateQuery) { return this.svc.listStates(q); }
  @Post('states') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('service_areas:manage') @ApiOperation({ summary: 'Create a state (India)' }) @ApiCreatedResponse({ type: StateDto })
  createState(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateStateDto, @ClientCtx() ctx: ClientContext) { return this.svc.createState(p, dto, ctx); }
  @Get('cities') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'List cities' }) @ApiOkResponse({ type: CityPage })
  listCities(@Query() q: CityQuery) { return this.svc.listCities(q); }
  @Post('cities') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('service_areas:manage') @ApiOperation({ summary: 'Create a city' }) @ApiCreatedResponse({ type: CityDto })
  createCity(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateCityDto, @ClientCtx() ctx: ClientContext) { return this.svc.createCity(p, dto, ctx); }
  @Patch('cities/:id') @RateLimit(20, 60) @RequirePermissions('service_areas:manage') @ApiOperation({ summary: 'Activate or deactivate a city' }) @ApiOkResponse({ type: CityDto })
  setCity(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: SetActiveDto, @ClientCtx() ctx: ClientContext) { return this.svc.setCityActive(p, id, b.isActive, ctx); }

  /* ---- service areas */
  @Get('service-areas') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'List service areas' }) @ApiOkResponse({ type: ServiceAreaPage })
  listAreas(@Query() q: ServiceAreaQuery) { return this.svc.listServiceAreas(q); }
  @Get('service-areas/:id') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'Get a service area with its GeoJSON boundary' }) @ApiOkResponse({ type: ServiceAreaDto })
  getArea(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getServiceArea(id); }
  @Post('service-areas') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('service_areas:manage') @ApiOperation({ summary: 'Create a service area (draft)', description: 'The boundary is GeoJSON in [longitude, latitude] order, validated by PostGIS (valid polygon, within world bounds, non-zero area).' }) @ApiCreatedResponse({ type: ServiceAreaDto })
  createArea(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateServiceAreaDto, @ClientCtx() ctx: ClientContext) { return this.svc.createServiceArea(p, dto, ctx); }
  @Patch('service-areas/:id') @RateLimit(30, 60) @RequirePermissions('service_areas:manage') @ApiOperation({ summary: 'Update a service area (the boundary only while not active)' }) @ApiOkResponse({ type: ServiceAreaDto })
  updateArea(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateServiceAreaDto, @ClientCtx() ctx: ClientContext) { return this.svc.updateServiceArea(p, id, dto, ctx); }
  @Post('service-areas/:id/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('service_areas:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Activate a service area', description: 'Refused when the boundary overlaps another active area.' }) @ApiOkResponse({ type: ServiceAreaDto })
  activateArea(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusReasonDto, @ClientCtx() ctx: ClientContext) { return this.svc.setServiceAreaStatus(p, id, 'active', b.reason, ctx); }
  @Post('service-areas/:id/deactivate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('service_areas:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Deactivate a service area', description: 'Withholds it from new quotations. Existing bookings are untouched.' }) @ApiOkResponse({ type: ServiceAreaDto })
  deactivateArea(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusReasonDto, @ClientCtx() ctx: ClientContext) { return this.svc.setServiceAreaStatus(p, id, 'inactive', b.reason, ctx); }

  /* ---- places */
  @Get('places') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'List places' }) @ApiOkResponse({ type: PlacePage })
  listPlaces(@Query() q: PlaceQuery) { return this.svc.listPlaces(q); }
  @Get('places/:id') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'Get a place' }) @ApiOkResponse({ type: PlaceDto })
  getPlace(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getPlace(id); }
  @Post('places') @HttpCode(201) @RateLimit(30, 60) @RequirePermissions('places:manage') @ApiOperation({ summary: 'Create a place' }) @ApiCreatedResponse({ type: PlaceDto })
  createPlace(@CurrentUser() p: AuthPrincipal, @Body() dto: CreatePlaceDto, @ClientCtx() ctx: ClientContext) { return this.svc.createPlace(p, dto, ctx); }
  @Patch('places/:id') @RateLimit(30, 60) @RequirePermissions('places:manage') @ApiOperation({ summary: 'Update a place, or activate / deactivate it with isActive' }) @ApiOkResponse({ type: PlaceDto })
  updatePlace(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePlaceDto, @ClientCtx() ctx: ClientContext) { return this.svc.updatePlace(p, id, dto, ctx); }

  /* ---- routes */
  @Get('routes') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'List routes' }) @ApiOkResponse({ type: RoutePage })
  listRoutes(@Query() q: RouteQuery) { return this.svc.listRoutes(q); }
  @Get('routes/:id') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'Get a route' }) @ApiOkResponse({ type: RouteDto })
  getRoute(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getRoute(id); }
  @Post('routes') @HttpCode(201) @RateLimit(30, 60) @RequirePermissions('routes:manage') @ApiOperation({ summary: 'Create a route (draft)', description: 'A route is one direction. A reverse route is never assumed: configure it explicitly with its own distance and duration.' }) @ApiCreatedResponse({ type: RouteDto })
  createRoute(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateRouteDto, @ClientCtx() ctx: ClientContext) { return this.svc.createRoute(p, dto, ctx); }
  @Patch('routes/:id') @RateLimit(30, 60) @RequirePermissions('routes:manage') @ApiOperation({ summary: 'Update a route (distance and duration only while not active)' }) @ApiOkResponse({ type: RouteDto })
  updateRoute(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRouteDto, @ClientCtx() ctx: ClientContext) { return this.svc.updateRoute(p, id, dto, ctx); }
  @Post('routes/:id/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('routes:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Activate a route' }) @ApiOkResponse({ type: RouteDto })
  activateRoute(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusReasonDto, @ClientCtx() ctx: ClientContext) { return this.svc.setRouteStatus(p, id, 'active', b.reason, ctx); }
  @Post('routes/:id/deactivate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('routes:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Deactivate a route' }) @ApiOkResponse({ type: RouteDto })
  deactivateRoute(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusReasonDto, @ClientCtx() ctx: ClientContext) { return this.svc.setRouteStatus(p, id, 'inactive', b.reason, ctx); }

  /* ---- travel packages */
  @Get('packages') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'List travel packages' }) @ApiOkResponse({ type: PackagePage })
  listPackages(@Query() q: PackageQuery) { return this.svc.listPackages(q); }
  @Get('packages/:id') @RateLimit(60, 60) @RequirePermissions('catalogue:read') @ApiOperation({ summary: 'Get a travel package' }) @ApiOkResponse({ type: PackageDto })
  getPackage(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getPackage(id); }
  @Post('packages') @HttpCode(201) @RateLimit(30, 60) @RequirePermissions('packages:manage') @ApiOperation({ summary: 'Create a travel package (draft)', description: 'A package carries inclusions only (hours, km, days). Its price comes from a tariff plan bound to it.' }) @ApiCreatedResponse({ type: PackageDto })
  createPackage(@CurrentUser() p: AuthPrincipal, @Body() dto: CreatePackageDto, @ClientCtx() ctx: ClientContext) { return this.svc.createPackage(p, dto, ctx); }
  @Patch('packages/:id') @RateLimit(30, 60) @RequirePermissions('packages:manage') @ApiOperation({ summary: 'Update a travel package (inclusions only while not active)' }) @ApiOkResponse({ type: PackageDto })
  updatePackage(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePackageDto, @ClientCtx() ctx: ClientContext) { return this.svc.updatePackage(p, id, dto, ctx); }
  @Post('packages/:id/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('packages:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Activate a travel package' }) @ApiOkResponse({ type: PackageDto })
  activatePackage(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusReasonDto, @ClientCtx() ctx: ClientContext) { return this.svc.setPackageStatus(p, id, 'active', b.reason, ctx); }
  @Post('packages/:id/deactivate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('packages:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Deactivate a travel package' }) @ApiOkResponse({ type: PackageDto })
  deactivatePackage(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusReasonDto, @ClientCtx() ctx: ClientContext) { return this.svc.setPackageStatus(p, id, 'inactive', b.reason, ctx); }
}
