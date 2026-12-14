import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { CreateVehicleDto, UpdateVehicleDto, VehicleActivationDto, VehicleComplianceReportDto, VehicleDetailDto, VehicleListDto, VehicleQueryDto, VehicleStatusChangeDto, VehicleStatusHistoryItemDto, VehicleStatusResultDto } from '../dto/vehicle.dto';
import { AdminVehiclesService } from './admin-vehicles.service';

/** Platform staff only. Partner-facing vehicle routes are intentionally absent in this release (decision D-01). */
@ApiTags('Admin vehicles')
@ApiBearerAuth()
@Controller('admin/vehicles')
export class AdminVehiclesController {
  constructor(private readonly vehicles: AdminVehiclesService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'Search vehicles', description: 'Requires vehicles:read. Filters: q (registration, manufacturer or model contains), status, categoryId, partnerId, platformOwned, serviceAreaId. Sorted by createdAt (default), registrationNumber, status or manufacturingYear with a stable id tie-break; page size is capped.' })
  @ApiOkResponse({ type: VehicleListDto })
  list(@Query() q: VehicleQueryDto) { return this.vehicles.list(q); }

  @Get(':vehicleId') @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'Vehicle details', description: 'Requires vehicles:read. Includes the category (with its operating eligibility), allowed status moves, required documents still missing for activation, and future commitments.' })
  @ApiOkResponse({ type: VehicleDetailDto })
  get(@Param('vehicleId', ParseUUIDPipe) id: string) { return this.vehicles.get(id); }

  @Get(':vehicleId/compliance') @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'Vehicle compliance evaluation', description: 'Requires vehicles:read. Per vehicle document type: effective requirement (baseline or policy, with the policy id), state (missing, scan_pending, scan_failed, infected, uploaded, under_review, rejected, expired, expiring_soon, approved), plus two verdicts: `administrative` (may staff activate) and `commercial` (may it be offered to customers / assigned: needs an active vehicle, an active AND commercially eligible category, an operational partner and compliant documents). Codes only: no document numbers, no file details.' })
  @ApiOkResponse({ type: VehicleComplianceReportDto })
  compliance(@Param('vehicleId', ParseUUIDPipe) id: string) { return this.vehicles.complianceReport(id); }

  @Get(':vehicleId/status-history') @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'Vehicle status history', description: 'Requires vehicles:read. Append-only, newest first, last 100.' })
  @ApiOkResponse({ description: '`{ items: VehicleStatusHistoryItemDto[] }`', type: [VehicleStatusHistoryItemDto] })
  history(@Param('vehicleId', ParseUUIDPipe) id: string) { return this.vehicles.history(id); }

  @Post() @HttpCode(201) @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Register a vehicle', description: 'Requires vehicles:manage. Always created as pending_approval (status cannot be supplied). The category must be active and the seat count must lie in its passenger range (driver or rider excluded; Bike and Scooty carry exactly 1). Registration numbers are normalised and unique among live vehicles (409 VEHICLE_REGISTRATION_IN_USE). Registration does not approve the vehicle or make it assignable.' })
  @ApiCreatedResponse({ type: VehicleDetailDto })
  register(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateVehicleDto, @ClientCtx() ctx: ClientContext) { return this.vehicles.register(p, dto, ctx); }

  @Patch(':vehicleId') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Update a vehicle', description: 'Requires vehicles:manage. Partial. Registration number, partner and status are not editable. Category or seating changes are re-validated against the category range; a category change is refused while future commitments exist. A retired vehicle accepts no changes.' })
  @ApiOkResponse({ type: VehicleDetailDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleDto, @ClientCtx() ctx: ClientContext) { return this.vehicles.update(p, id, dto, ctx); }

  @Post(':vehicleId/status') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('vehicles:manage') @RequireRecentAuth()
  @ApiOperation({ summary: 'Change vehicle status (not to active)', description: 'Requires vehicles:manage and a recent step-up. Targets inactive | maintenance | suspended | retired, each with a mandatory reason. Row-locked, audited, appends status history. Retirement is refused while future booking or standing assignments exist; other moves report the commitments and cancel nothing.' })
  @ApiOkResponse({ type: VehicleStatusResultDto })
  changeStatus(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) id: string, @Body() dto: VehicleStatusChangeDto, @ClientCtx() ctx: ClientContext) { return this.vehicles.changeStatus(p, id, dto.to, dto.reason, ctx); }

  @Post(':vehicleId/activate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('vehicles:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Approve / activate a vehicle', description: 'Requires vehicles:approve and a recent step-up. From pending_approval, inactive, maintenance or suspended. Gate: every required, assignment-blocking vehicle document type must be approved and unexpired (422 VEHICLE_NOT_COMPLIANT), and the seating must still fit the category. Activation is administrative: whether a category may be offered to customers is the separate operating-eligibility flag.' })
  @ApiOkResponse({ type: VehicleStatusResultDto })
  activate(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) id: string, @Body() dto: VehicleActivationDto, @ClientCtx() ctx: ClientContext) { return this.vehicles.activate(p, id, dto.reason, ctx); }
}
