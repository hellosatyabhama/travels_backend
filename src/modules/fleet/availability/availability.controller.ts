import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequireAnyPermission, RequirePermissions } from '../../auth/authorization/decorators';
import { AvailabilityService } from './availability.service';
import { MaintenanceService } from './maintenance.service';
import { AvailabilityBlockDto, CalendarDto, CalendarQueryDto, CancelMaintenanceDto, CompleteMaintenanceDto, CreateAvailabilityBlockDto, MaintenanceListDto, MaintenanceRecordDto, ScheduleMaintenanceDto, UpdateMaintenanceDto } from './availability.dto';

@ApiTags('Admin availability')
@ApiBearerAuth()
@Controller('admin')
export class AvailabilityController {
  constructor(private readonly blocks: AvailabilityService, private readonly maintenance: MaintenanceService) {}

  @Post('availability-blocks') @RateLimit(30, 60) @RequireAnyPermission('vehicles:manage', 'drivers:manage')
  @ApiOperation({
    summary: 'Block a vehicle or driver (operator block, leave, temporary unavailability)',
    description: 'Requires vehicles:manage (vehicle) or drivers:manage (driver). 409 AVAILABILITY_CONFLICT when the resource already has an active block in the period; 409 BLOCK_CONFLICTS_WITH_COMMITMENT while a live booking assignment overlaps (reassign first: a block never overrides a commitment). New assignments over an active block are refused by the assignment guard. Maintenance windows use maintenance records.',
  })
  @ApiCreatedResponse({ type: AvailabilityBlockDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateAvailabilityBlockDto, @ClientCtx() ctx: ClientContext) { return this.blocks.create(p, dto, ctx); }

  @Delete('availability-blocks/:id') @HttpCode(200) @RateLimit(30, 60) @RequireAnyPermission('vehicles:manage', 'drivers:manage')
  @ApiOperation({ summary: 'Release a staff-managed block', description: 'The record is kept (status released). Maintenance blocks are released by completing or cancelling their maintenance record; booking-flow blocks cannot be released here.' })
  @ApiOkResponse({ type: AvailabilityBlockDto })
  release(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.blocks.release(p, id, ctx); }

  @Get('vehicles/:vehicleId/calendar') @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'Vehicle calendar', description: 'Requires vehicles:read. Active blocks, live booking assignments and standing assignments overlapping the range (at most 62 days, at most 500 items). No customer data.' })
  @ApiOkResponse({ type: CalendarDto })
  vehicleCalendar(@Param('vehicleId', ParseUUIDPipe) id: string, @Query() q: CalendarQueryDto) { return this.blocks.calendar('vehicle', id, q.from, q.to); }

  @Get('drivers/:driverId/calendar') @RateLimit(120, 60) @RequirePermissions('drivers:read')
  @ApiOperation({ summary: 'Driver calendar', description: 'Requires drivers:read. Same shape and bounds as the vehicle calendar.' })
  @ApiOkResponse({ type: CalendarDto })
  driverCalendar(@Param('driverId', ParseUUIDPipe) id: string, @Query() q: CalendarQueryDto) { return this.blocks.calendar('driver', id, q.from, q.to); }

  // ── maintenance (11.21) ──
  @Get('vehicles/:vehicleId/maintenance') @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'Maintenance records of a vehicle', description: 'Requires vehicles:read. Newest first, at most 200.' })
  @ApiOkResponse({ type: MaintenanceListDto })
  listMaintenance(@Param('vehicleId', ParseUUIDPipe) id: string) { return this.maintenance.list(id); }

  @Post('vehicles/:vehicleId/maintenance') @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Schedule maintenance', description: 'Requires vehicles:manage. Creates the record and its mirrored calendar block. Does not change the vehicle status. 409 MAINTENANCE_CONFLICTS_WITH_COMMITMENT while a live assignment overlaps; 409 AVAILABILITY_CONFLICT on an overlapping block.' })
  @ApiCreatedResponse({ type: MaintenanceRecordDto })
  schedule(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) id: string, @Body() dto: ScheduleMaintenanceDto, @ClientCtx() ctx: ClientContext) { return this.maintenance.schedule(p, id, dto, ctx); }

  @Patch('maintenance/:id') @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Reschedule or edit an open maintenance record', description: 'Requires vehicles:manage. Only scheduled or in-progress records; a new window is checked like a new schedule and the mirrored block follows it.' })
  @ApiOkResponse({ type: MaintenanceRecordDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMaintenanceDto, @ClientCtx() ctx: ClientContext) { return this.maintenance.update(p, id, dto, ctx); }

  @Post('maintenance/:id/start') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Mark maintenance in progress' }) @ApiOkResponse({ type: MaintenanceRecordDto })
  start(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.maintenance.start(p, id, ctx); }

  @Post('maintenance/:id/complete') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Complete maintenance', description: 'Records completion (and optionally odometer and cost) and releases the calendar block immediately.' }) @ApiOkResponse({ type: MaintenanceRecordDto })
  complete(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CompleteMaintenanceDto, @ClientCtx() ctx: ClientContext) { return this.maintenance.complete(p, id, dto, ctx); }

  @Post('maintenance/:id/cancel') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Cancel maintenance', description: 'Requires a reason. Releases the calendar block.' }) @ApiOkResponse({ type: MaintenanceRecordDto })
  cancel(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelMaintenanceDto, @ClientCtx() ctx: ClientContext) { return this.maintenance.cancel(p, id, dto.reason, ctx); }
}
