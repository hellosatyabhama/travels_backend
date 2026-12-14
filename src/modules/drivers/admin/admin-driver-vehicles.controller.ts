import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { AdminDriverVehiclesService } from './admin-driver-vehicles.service';
import { AssignVehicleDto, DriverVehicleAssignmentDto, DriverVehicleAssignmentListDto } from './driver-vehicle.dto';

@ApiTags('Admin drivers')
@ApiBearerAuth()
@Controller('admin/drivers/:driverId/vehicle-assignments')
export class AdminDriverVehiclesController {
  constructor(private readonly svc: AdminDriverVehiclesService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('drivers:read')
  @ApiOperation({ summary: "A driver's standing vehicle assignments", description: 'Requires drivers:read. Newest first, at most 100.' })
  @ApiOkResponse({ type: DriverVehicleAssignmentListDto })
  list(@Param('driverId', ParseUUIDPipe) id: string) { return this.svc.list(id); }

  @Post() @RateLimit(30, 60) @RequirePermissions('drivers:manage') @RequireRecentAuth()
  @ApiOperation({
    summary: 'Assign a vehicle to a driver (standing assignment)',
    description: 'Requires drivers:manage and recent step-up. 422 ASSIGNMENT_BLOCKED lists every blocker (driver or vehicle not eligible, PARTNER_MISMATCH, LICENCE_CLASS_INCOMPATIBLE, CATEGORY_NOT_ACTIVE ...); 409 DRIVER_ALREADY_ASSIGNED / VEHICLE_ALREADY_ASSIGNED on an overlapping assignment. A driver is only paired with a vehicle of the same owner. Never touches bookings.',
  })
  @ApiCreatedResponse({ type: DriverVehicleAssignmentDto })
  assign(@CurrentUser() p: AuthPrincipal, @Param('driverId', ParseUUIDPipe) id: string, @Body() dto: AssignVehicleDto, @ClientCtx() ctx: ClientContext) {
    return this.svc.assign(p, id, dto.vehicleId, dto.startsAt, ctx);
  }

  @Delete(':assignmentId') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('drivers:manage') @RequireRecentAuth()
  @ApiOperation({ summary: 'End a standing assignment', description: 'Requires drivers:manage and recent step-up. The record is kept (status ended). Ending is never blocked by eligibility and never touches bookings.' })
  @ApiOkResponse({ type: DriverVehicleAssignmentDto })
  end(@CurrentUser() p: AuthPrincipal, @Param('driverId', ParseUUIDPipe) id: string, @Param('assignmentId', ParseUUIDPipe) aid: string, @ClientCtx() ctx: ClientContext) {
    return this.svc.end(p, id, aid, ctx);
  }
}
