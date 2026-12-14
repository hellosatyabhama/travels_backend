import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions } from '../../auth/authorization/decorators';
import { DocumentConfig } from '../../documents/document.config';
import { readSingleFileUpload } from '../../documents/admin/document-upload';
import { DriverSelfService } from './driver-self.service';
import { DriverDocumentDto, DriverDocumentListDto, DriverDocumentRequirementDto, DriverMeDto, DriverVehicleResponseDto, OnboardingProgressDto, SubmitLicenceDto, UpdateDriverProfileDto } from './driver-self.dto';

const TYPE_CODE = /^[A-Z0-9_]{2,60}$/;
const ALLOWED_FIELDS = new Set(['documentTypeCode', 'issuedOn', 'expiresOn']);

/**
 * Driver self-service (driver mobile application). The driver is resolved from the session: there is no driver id in any path.
 * Onboarding permissions only (`profile:manage`, `documents:upload_own`), which an unapproved or ineligible driver keeps.
 */
@ApiTags('Driver self-service')
@ApiBearerAuth()
@Controller('driver')
export class DriverSelfController {
  constructor(private readonly svc: DriverSelfService, private readonly cfg: DocumentConfig) {}

  @Get('me') @RateLimit(120, 60) @RequirePermissions('profile:manage')
  @ApiOperation({ summary: 'My driver profile, licence summary and onboarding progress', description: 'The licence number is never returned in full (masked). `onboarding.state` is derived and drives mobile navigation.' })
  @ApiOkResponse({ type: DriverMeDto })
  me(@CurrentUser() p: AuthPrincipal) { return this.svc.me(p); }

  @Get('vehicle') @RateLimit(120, 60) @RequirePermissions('profile:manage')
  @ApiOperation({ summary: 'My assigned vehicle', description: 'The vehicle of my current standing assignment, or `{ vehicle: null }`. Assignments are made by staff. `currentlyAssignable` reports whether the vehicle is currently eligible for NEW work; an existing assignment is never hidden by it.' })
  @ApiOkResponse({ type: DriverVehicleResponseDto })
  vehicle(@CurrentUser() p: AuthPrincipal) { return this.svc.myVehicle(p); }

  @Patch('me') @RateLimit(30, 60) @RequirePermissions('profile:manage')
  @ApiOperation({ summary: 'Update my profile (display name, date of birth)', description: 'Closed field list. Approval, eligibility, partner, availability and licence data cannot be changed here (unknown fields answer 400). Not allowed for rejected or suspended profiles.' })
  @ApiOkResponse({ type: DriverMeDto })
  update(@CurrentUser() p: AuthPrincipal, @Body() dto: UpdateDriverProfileDto, @ClientCtx() ctx: ClientContext) { return this.svc.updateProfile(p, dto, ctx); }

  @Put('licence') @RateLimit(10, 300) @RequirePermissions('profile:manage')
  @ApiOperation({ summary: 'Submit my driving licence details', description: 'Allowed while onboarding is open (pending_documents or changes_requested). The number is encrypted at rest; a number that cannot be registered answers 409 LICENCE_UNAVAILABLE without saying why. Syntactic validation only: the licence is not verified with any authority.' })
  @ApiOkResponse({ type: DriverMeDto })
  licence(@CurrentUser() p: AuthPrincipal, @Body() dto: SubmitLicenceDto, @ClientCtx() ctx: ClientContext) { return this.svc.submitLicence(p, dto, ctx); }

  @Get('document-requirements') @RateLimit(60, 60) @RequirePermissions('documents:upload_own')
  @ApiOperation({ summary: 'Document types I must submit, with the status of each' })
  @ApiOkResponse({ type: [DriverDocumentRequirementDto] })
  async requirements(@CurrentUser() p: AuthPrincipal) { return { items: await this.svc.requirements(p) }; }

  @Get('documents') @RateLimit(60, 60) @RequirePermissions('documents:upload_own')
  @ApiOperation({ summary: 'My documents', description: 'Review outcome and rejection reasons only. No scan internals, hashes, document numbers or file paths.' })
  @ApiOkResponse({ type: DriverDocumentListDto })
  async documents(@CurrentUser() p: AuthPrincipal) { return { items: await this.svc.listDocuments(p) }; }

  @Get('documents/:documentId') @RateLimit(60, 60) @RequirePermissions('documents:upload_own')
  @ApiOperation({ summary: 'One of my documents', description: 'Another driver\'s document id answers 404.' })
  @ApiOkResponse({ type: DriverDocumentDto })
  document(@CurrentUser() p: AuthPrincipal, @Param('documentId', ParseUUIDPipe) id: string) { return this.svc.getDocument(p, id); }

  @Post('documents') @HttpCode(201) @RateLimit(20, 300) @RequirePermissions('documents:upload_own')
  @ApiOperation({ summary: 'Upload (or resubmit) a document', description: 'multipart/form-data: one part "file" (PDF, JPEG or PNG) plus documentTypeCode (required), issuedOn and expiresOn (YYYY-MM-DD). The upload is quarantined until scanned and then reviewed by staff; a clean scan is not an approval. Rejected or suspended profiles answer 409 DRIVER_NOT_ACCEPTING_DOCUMENTS.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file', 'documentTypeCode'], properties: { file: { type: 'string', format: 'binary' }, documentTypeCode: { type: 'string', example: 'DRIVER_LICENCE' }, issuedOn: { type: 'string', example: '2020-03-01' }, expiresOn: { type: 'string', example: '2030-02-28' } } } })
  @ApiCreatedResponse({ type: DriverDocumentDto })
  async upload(@CurrentUser() p: AuthPrincipal, @Req() req: FastifyRequest, @ClientCtx() ctx: ClientContext) {
    const { file, fields } = await readSingleFileUpload(req, this.cfg.maxBytes, ALLOWED_FIELDS);
    if (!fields.documentTypeCode || !TYPE_CODE.test(fields.documentTypeCode)) throw new BadRequestException({ message: 'documentTypeCode is required (e.g. DRIVER_LICENCE)', code: 'INVALID_DOCUMENT_TYPE' });
    return this.svc.uploadDocument(p, { file, documentTypeCode: fields.documentTypeCode, issuedOn: fields.issuedOn, expiresOn: fields.expiresOn }, ctx);
  }

  @Get('onboarding') @RateLimit(120, 60) @RequirePermissions('profile:manage')
  @ApiOperation({ summary: 'Onboarding progress (derived state)' })
  @ApiOkResponse({ type: OnboardingProgressDto })
  progress(@CurrentUser() p: AuthPrincipal) { return this.svc.progress(p); }

  @Post('onboarding/submit') @HttpCode(200) @RateLimit(10, 300) @RequirePermissions('profile:manage')
  @ApiOperation({ summary: 'Submit onboarding for review', description: 'pending_documents or changes_requested -> under_review. Needs a display name, a valid licence and a submitted (not rejected, not expired) document for every required type; otherwise 422 ONBOARDING_INCOMPLETE lists what is missing. Submission never approves the driver or makes them eligible.' })
  @ApiOkResponse({ type: DriverMeDto })
  submit(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) { return this.svc.submitOnboarding(p, ctx); }
}
