import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { paged } from '../dispatch/dispatch-dto-support';
import { AdminIncidentDto, AdminIncidentPage, ContactDto, ContactViewDto, EscalateIncidentDto, IncidentContactsDto, IncidentNoteDto, IncidentsQuery, MyIncidentDto, MyIncidentPage, ReportIncidentDto, ResolveIncidentDto, SosDto, SosResultDto, UpdateContactDto } from './safety.dto';
import { SafetyService } from './safety.service';

const KEY = { name: 'Idempotency-Key', required: true, description: '8-128 characters (letters, digits, . _ : -). Reuse it when retrying.' };

/**
 * Safety for customers and drivers. An SOS is a RECORD that SB Travels staff can see in their queue. It does not call the police, an ambulance or any
 * emergency service, and the platform does not claim round-the-clock monitoring: the response always says so.
 */
@ApiTags('Safety')
@ApiBearerAuth()
@Controller('safety')
export class SafetyController {
  constructor(private readonly svc: SafetyService) {}

  @Post('sos') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('safety:trigger_sos') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Raise an SOS alert for staff', description: 'Creates an alert and a high-severity incident in the staff queue. One open alert per trip: pressing it twice returns the same alert. A location is stored only if you send it. This does NOT contact emergency services.' }) @ApiOkResponse({ type: SosResultDto })
  sos(@CurrentUser() p: AuthPrincipal, @Body() dto: SosDto, @Headers('idempotency-key') key: string | undefined) { return this.svc.sos(p, dto, key); }

  @Post('incidents') @HttpCode(201) @RateLimit(10, 60) @RequirePermissions('safety:trigger_sos') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Report a safety incident', description: 'Types: accident, harassment, breakdown, route_deviation, medical, other. Severity is set by staff; a new report starts at medium.' }) @ApiOkResponse({ type: MyIncidentDto })
  report(@CurrentUser() p: AuthPrincipal, @Body() dto: ReportIncidentDto, @Headers('idempotency-key') key: string | undefined) { return this.svc.report(p, dto, key); }

  @Get('incidents') @RateLimit(60, 60) @RequirePermissions('safety:trigger_sos') @ApiOperation({ summary: 'My safety reports' }) @ApiOkResponse({ type: MyIncidentPage })
  async mine(@CurrentUser() p: AuthPrincipal, @Query() q: PaginationDto) { return paged(await this.svc.listMine(p.userId, q.limit, q.skip), q); }

  @Get('incidents/:id') @RateLimit(60, 60) @RequirePermissions('safety:trigger_sos') @ApiOperation({ summary: 'One of my reports', description: 'Status only. Staff notes and severity are not shown to the reporter.' }) @ApiOkResponse({ type: MyIncidentDto })
  one(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getMine(p.userId, id); }

  @Get('emergency-contacts') @RateLimit(60, 60) @RequirePermissions('safety:trigger_sos') @ApiOperation({ summary: 'My emergency contacts' }) @ApiOkResponse({ type: [ContactViewDto] })
  contacts(@CurrentUser() p: AuthPrincipal) { return this.svc.contacts(p.userId); }

  @Post('emergency-contacts') @HttpCode(201) @RateLimit(10, 60) @RequirePermissions('safety:trigger_sos') @ApiOperation({ summary: 'Add an emergency contact (up to 5)' }) @ApiOkResponse({ type: ContactViewDto })
  add(@CurrentUser() p: AuthPrincipal, @Body() dto: ContactDto) { return this.svc.addContact(p.userId, dto); }

  @Patch('emergency-contacts/:id') @RateLimit(20, 60) @RequirePermissions('safety:trigger_sos') @ApiOperation({ summary: 'Change an emergency contact' }) @ApiOkResponse({ type: ContactViewDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateContactDto) { return this.svc.updateContact(p.userId, id, dto); }

  @Delete('emergency-contacts/:id') @HttpCode(204) @RateLimit(20, 60) @RequirePermissions('safety:trigger_sos') @ApiOperation({ summary: 'Remove an emergency contact' }) @ApiNoContentResponse({ description: 'Removed.' })
  async remove(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { await this.svc.removeContact(p.userId, id); }
}

/** Staff response. safety:read sees the queue and detail; acting needs safety:respond; closing out needs a recent re-authentication. */
@ApiTags('Admin: safety')
@ApiBearerAuth()
@Controller('admin/safety/incidents')
export class AdminSafetyController {
  constructor(private readonly svc: SafetyService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('safety:read') @ApiOperation({ summary: 'Safety incident queue (critical first, then oldest)' }) @ApiOkResponse({ type: AdminIncidentPage })
  async list(@Query() q: IncidentsQuery) { return paged(await this.svc.listAdmin({ status: q.status, severity: q.severity, type: q.type, open: q.open, limit: q.limit, offset: q.skip }), q); }

  @Get(':id') @RateLimit(60, 60) @RequirePermissions('safety:read') @ApiOperation({ summary: 'One incident with its timeline, SOS alerts and any location the reporter sent', description: 'Emergency contacts are NOT included: they have their own audited endpoint.' }) @ApiOkResponse({ type: AdminIncidentDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getAdmin(p, id, false); }

  @Get(':id/emergency-contacts') @RateLimit(20, 60) @RequirePermissions('safety:respond') @ApiOperation({ summary: 'The reporter\'s emergency contacts', description: 'Responders only. Every read is audited.' }) @ApiOkResponse({ type: IncidentContactsDto })
  async emergencyContacts(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { const d: any = await this.svc.getAdmin(p, id, true); return { emergencyContacts: d.emergencyContacts }; }

  @Post(':id/acknowledge') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('safety:respond') @ApiOperation({ summary: 'Take an incident', description: 'The first to acknowledge is the responsible staff member on record. Repeating it changes nothing.' }) @ApiOkResponse({ type: AdminIncidentDto })
  acknowledge(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.acknowledge(p, id); }

  @Post(':id/start') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('safety:respond') @ApiOperation({ summary: 'Mark the response in progress' }) @ApiOkResponse({ type: AdminIncidentDto })
  start(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.start(p, id); }

  @Post(':id/escalate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('safety:respond') @ApiOperation({ summary: 'Escalate internally (raises the severity)', description: 'An internal record. It notifies nobody and contacts no authority.' }) @ApiOkResponse({ type: AdminIncidentDto })
  escalate(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EscalateIncidentDto) { return this.svc.escalate(p, id, dto); }

  @Post(':id/notes') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('safety:respond') @ApiOperation({ summary: 'Add a note to the timeline (staff only)' }) @ApiOkResponse({ type: AdminIncidentDto })
  note(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IncidentNoteDto) { return this.svc.note(p, id, dto.note); }

  @Post(':id/resolve') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('safety:respond') @RequireRecentAuth() @ApiOperation({ summary: 'Resolve the incident', description: 'Needs a recent re-authentication. The incident must be acknowledged first.' }) @ApiOkResponse({ type: AdminIncidentDto })
  resolve(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveIncidentDto) { return this.svc.resolve(p, id, dto); }

  @Post(':id/close') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('safety:respond') @RequireRecentAuth() @ApiOperation({ summary: 'Close a resolved incident (final)' }) @ApiOkResponse({ type: AdminIncidentDto })
  close(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.close(p, id); }
}
