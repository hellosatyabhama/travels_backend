import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ApiEnvelope, ApiErrors } from '../../../common/swagger/api-envelope';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequireAnyPermission, RequirePermissions } from '../../auth/authorization/decorators';
import { PagedDto } from '../common';
import { CategoryCardDto, CreateQuoteDto, EstimateDto, FareDto, JourneyDto, SearchResultDto } from '../pricing/journey.dto';
import { PackageCatalogueQuery, PlaceSearchQuery, PublicPackageDto, PublicPlaceDto, PublicServiceAreaDto, PublicServiceTypeDto, QuoteDto, QuoteListQuery } from './customer.dto';
import { CustomerCommercialService } from './customer.service';

class CategoryFeatureOut { @ApiProperty() code: string; @ApiProperty() label: string }
class PublicCategoryDto extends CategoryCardDto { @ApiProperty({ type: [CategoryFeatureOut] }) features: CategoryFeatureOut[]; }
class EstimateResultDto {
  @ApiProperty() serviceTypeId: string; @ApiProperty() serviceAreaId: string; @ApiProperty({ type: CategoryCardDto }) category: CategoryCardDto;
  @ApiProperty() pickupAt: string; @ApiProperty() estimatedEndAt: string; @ApiProperty({ type: Number, nullable: true }) distanceKm: number | null; @ApiProperty({ type: Number, nullable: true }) durationMinutes: number | null;
  @ApiProperty({ type: FareDto }) fare: FareDto; @ApiProperty({ type: String, nullable: true, description: 'Echoes the code only when it was validated for this journey.' }) promotionCode: string | null;
  @ApiProperty({ description: 'Always false: an estimate holds nothing.' }) availabilityGuaranteed: boolean;
}
const QuotePage = PagedDto(QuoteDto, 'QuotePage');

/**
 * Customer API: discovery, search, fare estimation and quotations. Every route needs a signed-in account holding `quotes:create` (customers)
 * or `catalogue:read` (staff). Nothing here books, holds or pays: it ends at a quotation. Amounts are integers in paise; instants are
 * ISO-8601 with an offset; the business time zone is Asia/Kolkata.
 */
@ApiTags('Customer: catalogue, search and quotations')
@ApiBearerAuth()
@ApiErrors(401, 403, 429)
@Controller()
export class CustomerCommercialController {
  constructor(private readonly svc: CustomerCommercialService) {}

  @Get('catalogue/service-types') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Active service types' }) @ApiEnvelope(200, [PublicServiceTypeDto])
  serviceTypes() { return this.svc.serviceTypes(); }
  @Get('catalogue/service-areas') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read')
  @ApiOperation({ summary: 'Service areas we currently serve', description: 'Active service areas only, with their city, state, time zone and minimum lead time, ordered by name. Use it to show coverage before a search. It is informational: you never send a service area to search, quote or book, because the server resolves the area from the pickup place and answers 422 SERVICE_AREA_NOT_COVERED when there is none. An empty array means no area is serving yet. The list is bounded to 500 areas and has no pagination and no truncation indicator.' }) @ApiEnvelope(200, [PublicServiceAreaDto])
  serviceAreas() { return this.svc.serviceAreas(); }
  @ApiErrors(400, 404) @Get('catalogue/places') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Search public places (airports, stations, landmarks)', description: 'Bounded: at most CATALOGUE_PLACE_SEARCH_MAX rows, ordered by name. Customer saved addresses are never included.' }) @ApiEnvelope(200, [PublicPlaceDto])
  places(@Query() q: PlaceSearchQuery) { return this.svc.places(q); }
  @ApiErrors(400) @Get('catalogue/packages') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Active travel packages' }) @ApiEnvelope(200, [PublicPackageDto])
  packages(@Query() q: PackageCatalogueQuery) { return this.svc.packages(q); }
  @Get('catalogue/vehicle-categories') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Vehicle categories that can be offered', description: 'Only active, commercially eligible categories. Draft, inactive and compliance-pending categories (including Bike and Scooty until approved) are never listed. A category is not a vehicle: choosing one reserves nothing.' }) @ApiEnvelope(200, [PublicCategoryDto])
  categories() { return this.svc.vehicleCategories(); }

  @ApiErrors(400, 422) @Post('search') @HttpCode(200) @RateLimit(30, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Search offerable categories with a price indication', description: 'Stateless: nothing is stored, held or promised. Only categories with a resolved tariff are listed.' }) @ApiEnvelope(200, SearchResultDto)
  search(@Body() j: JourneyDto) { return this.svc.search(j); }
  @ApiErrors(400, 422) @Post('quotes/estimate') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('quotes:create') @ApiOperation({ summary: 'Estimate the fare of one category (not stored)' }) @ApiEnvelope(200, EstimateResultDto)
  estimate(@CurrentUser() p: AuthPrincipal, @Body() e: EstimateDto) { return this.svc.estimate(p.userId, e); }
  @ApiErrors(400, 422) @Post('quotes') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('quotes:create') @ApiOperation({ summary: 'Create a quotation', description: 'The server prices the journey and stores an immutable snapshot. The quotation expires; it is not a booking, holds no vehicle and redeems no promotion.' }) @ApiEnvelope(201, QuoteDto)
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateQuoteDto, @ClientCtx() ctx: ClientContext) { return this.svc.createQuote(p, dto, ctx); }
  @ApiErrors(400) @Get('quotes') @RateLimit(60, 60) @RequirePermissions('quotes:create') @ApiOperation({ summary: 'My quotations (newest first)' }) @ApiEnvelope(200, QuotePage)
  mine(@CurrentUser() p: AuthPrincipal, @Query() q: QuoteListQuery) { return this.svc.listMine(p.userId, q); }
  @ApiErrors(400, 404) @Get('quotes/:id') @RateLimit(60, 60) @RequirePermissions('quotes:create') @ApiOperation({ summary: 'One of my quotations', description: 'Another customer\'s quotation answers 404.' }) @ApiEnvelope(200, QuoteDto)
  one(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getMine(p.userId, id); }
}
