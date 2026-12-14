import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequireAnyPermission, RequirePermissions } from '../../auth/authorization/decorators';
import { PagedDto } from '../common';
import { CategoryCardDto, CreateQuoteDto, EstimateDto, FareDto, JourneyDto, SearchResultDto } from '../pricing/journey.dto';
import { PackageCatalogueQuery, PlaceSearchQuery, PublicPackageDto, PublicPlaceDto, PublicServiceTypeDto, QuoteDto, QuoteListQuery } from './customer.dto';
import { CustomerCommercialService } from './customer.service';

class CategoryFeatureOut { @ApiProperty() code: string; @ApiProperty() label: string }
class PublicCategoryDto extends CategoryCardDto { @ApiProperty({ type: [CategoryFeatureOut] }) features: CategoryFeatureOut[]; }
class EstimateResultDto {
  @ApiProperty() serviceTypeId: string; @ApiProperty() serviceAreaId: string; @ApiProperty({ type: CategoryCardDto }) category: CategoryCardDto;
  @ApiProperty() pickupAt: string; @ApiProperty() estimatedEndAt: string; @ApiProperty({ nullable: true }) distanceKm: number | null; @ApiProperty({ nullable: true }) durationMinutes: number | null;
  @ApiProperty({ type: FareDto }) fare: FareDto; @ApiProperty({ nullable: true, description: 'Echoes the code only when it was validated for this journey.' }) promotionCode: string | null;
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
@Controller()
export class CustomerCommercialController {
  constructor(private readonly svc: CustomerCommercialService) {}

  @Get('catalogue/service-types') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Active service types' }) @ApiOkResponse({ type: [PublicServiceTypeDto] })
  serviceTypes() { return this.svc.serviceTypes(); }
  @Get('catalogue/places') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Search public places (airports, stations, landmarks)', description: 'Bounded: at most CATALOGUE_PLACE_SEARCH_MAX rows, ordered by name. Customer saved addresses are never included.' }) @ApiOkResponse({ type: [PublicPlaceDto] })
  places(@Query() q: PlaceSearchQuery) { return this.svc.places(q); }
  @Get('catalogue/packages') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Active travel packages' }) @ApiOkResponse({ type: [PublicPackageDto] })
  packages(@Query() q: PackageCatalogueQuery) { return this.svc.packages(q); }
  @Get('catalogue/vehicle-categories') @RateLimit(60, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Vehicle categories that can be offered', description: 'Only active, commercially eligible categories. Draft, inactive and compliance-pending categories (including Bike and Scooty until approved) are never listed. A category is not a vehicle: choosing one reserves nothing.' }) @ApiOkResponse({ type: [PublicCategoryDto] })
  categories() { return this.svc.vehicleCategories(); }

  @Post('search') @HttpCode(200) @RateLimit(30, 60) @RequireAnyPermission('quotes:create', 'catalogue:read') @ApiOperation({ summary: 'Search offerable categories with a price indication', description: 'Stateless: nothing is stored, held or promised. Only categories with a resolved tariff are listed.' }) @ApiOkResponse({ type: SearchResultDto })
  search(@Body() j: JourneyDto) { return this.svc.search(j); }
  @Post('quotes/estimate') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('quotes:create') @ApiOperation({ summary: 'Estimate the fare of one category (not stored)' }) @ApiOkResponse({ type: EstimateResultDto })
  estimate(@CurrentUser() p: AuthPrincipal, @Body() e: EstimateDto) { return this.svc.estimate(p.userId, e); }
  @Post('quotes') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('quotes:create') @ApiOperation({ summary: 'Create a quotation', description: 'The server prices the journey and stores an immutable snapshot. The quotation expires; it is not a booking, holds no vehicle and redeems no promotion.' }) @ApiCreatedResponse({ type: QuoteDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateQuoteDto, @ClientCtx() ctx: ClientContext) { return this.svc.createQuote(p, dto, ctx); }
  @Get('quotes') @RateLimit(60, 60) @RequirePermissions('quotes:create') @ApiOperation({ summary: 'My quotations (newest first)' }) @ApiOkResponse({ type: QuotePage })
  mine(@CurrentUser() p: AuthPrincipal, @Query() q: QuoteListQuery) { return this.svc.listMine(p.userId, q); }
  @Get('quotes/:id') @RateLimit(60, 60) @RequirePermissions('quotes:create') @ApiOperation({ summary: 'One of my quotations', description: 'Another customer\'s quotation answers 404.' }) @ApiOkResponse({ type: QuoteDto })
  one(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getMine(p.userId, id); }
}
