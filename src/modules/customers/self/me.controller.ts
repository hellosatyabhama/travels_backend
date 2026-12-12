import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Patch, PayloadTooLargeException, Post, Req, Res, StreamableFile, UnsupportedMediaTypeException } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags, ApiProduces } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import { RawResponse } from '../../../common/decorators/raw-response.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { MessageDto } from '../../auth/dto/common.dto';
import { CUSTOMER_LIMITS } from '../customer.constants';
import {
  CreateDeletionRequestDto, CustomerProfileDto, DeactivateDto, DeactivationResultDto, DeletionRequestDto, PreferencesDto, PrivacyDto,
  UpdatePreferencesDto, UpdatePrivacyDto, UpdateProfileDto,
} from '../dto/customer.dto';
import { ProfilePictureService } from '../media/profile-picture.service';
import { CustomerLifecycleService } from './customer-lifecycle.service';
import { CustomerProfileService } from './customer-profile.service';

/**
 * Customer self-service. The customer is always resolved from the access token: no route takes a customer id.
 * Guard chain (global): authenticate -> account status (active) -> permission `profile:manage` -> recent auth where marked.
 * A non-customer account (driver, staff) is refused with 403 CUSTOMER_PROFILE_REQUIRED by the service.
 */
@ApiTags('Customer profile')
@ApiBearerAuth()
@RequirePermissions('profile:manage')
@Controller('me')
export class MeController {
  constructor(private readonly profile: CustomerProfileService, private readonly picture: ProfilePictureService, private readonly lifecycle: CustomerLifecycleService) {}

  @Get() @RateLimit(120, 60)
  @ApiOperation({ summary: 'My customer profile', description: 'Identity data (email, mobile, verification state, status) comes from the users module; profile data from the customer module. No credentials, no storage paths.' })
  @ApiOkResponse({ type: CustomerProfileDto })
  get(@CurrentUser() p: AuthPrincipal) { return this.profile.get(p); }

  @Patch() @RateLimit(30, 60)
  @ApiOperation({ summary: 'Update my profile (allow-listed fields)', description: 'Editable: displayName, dateOfBirth, alternateContactName, alternateContactPhone, timezone. Any other property (email, mobile, status, roles, verification flags ...) is rejected with 400. Contact changes use the identity workflows and never mark anything verified.' })
  @ApiOkResponse({ type: CustomerProfileDto })
  update(@CurrentUser() p: AuthPrincipal, @Body() dto: UpdateProfileDto, @ClientCtx() ctx: ClientContext) { return this.profile.update(p, dto, ctx); }

  // ───────── profile picture ─────────
  @Post('profile-picture') @RateLimit(10, 300)
  @ApiOperation({ summary: 'Upload or replace my profile picture', description: `multipart/form-data, one part named "file". JPEG or PNG only, up to ${CUSTOMER_LIMITS.profilePicture.maxBytes} bytes, ${CUSTOMER_LIMITS.profilePicture.minSide}-${CUSTOMER_LIMITS.profilePicture.maxSide}px per side, at most ${CUSTOMER_LIMITS.profilePicture.maxPixels} pixels. The extension, declared type and file signature must agree. EXIF/GPS and other metadata are stripped. The previous picture is kept until the new one is committed.` })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @ApiCreatedResponse({ type: CustomerProfileDto })
  async upload(@CurrentUser() p: AuthPrincipal, @Req() req: FastifyRequest, @ClientCtx() ctx: ClientContext) {
    if (!req.isMultipart()) throw new UnsupportedMediaTypeException({ message: 'multipart/form-data is required', code: 'UNSUPPORTED_MEDIA_TYPE' });
    // preservePath keeps any directory part of the client file name so the validator rejects it instead of it being silently trimmed.
    const part = await req.file({ preservePath: true, limits: { fileSize: CUSTOMER_LIMITS.profilePicture.maxBytes, files: 1, fields: 0 } } as never)
      .catch(() => { throw new BadRequestException({ message: 'The multipart body must contain exactly one file part named "file"', code: 'FILE_REQUIRED' }); });
    if (!part) throw new BadRequestException({ message: 'A file part named "file" is required', code: 'FILE_REQUIRED' });
    if (part.fieldname !== 'file') throw new BadRequestException({ message: 'The file part must be named "file"', code: 'FILE_REQUIRED' });
    let buffer: Buffer;
    try { buffer = await part.toBuffer(); } catch { throw new PayloadTooLargeException({ message: `The file exceeds ${CUSTOMER_LIMITS.profilePicture.maxBytes} bytes`, code: 'FILE_TOO_LARGE' }); }
    if (part.file.truncated) throw new PayloadTooLargeException({ message: `The file exceeds ${CUSTOMER_LIMITS.profilePicture.maxBytes} bytes`, code: 'FILE_TOO_LARGE' });
    await this.picture.upload(p, { buffer, mimetype: part.mimetype, filename: part.filename }, ctx);
    return this.profile.get(p);
  }

  @Get('profile-picture') @RawResponse() @RateLimit(60, 60)
  @ApiOperation({ summary: 'Download my profile picture', description: 'Streams the private file through the API. Only the owner can read it; integrity is verified against the stored SHA-256. Served with nosniff and no-store.' })
  @ApiProduces('image/jpeg', 'image/png')
  async download(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const f = await this.picture.download(p, ctx);
    reply.header('Content-Type', f.mime).header('Content-Length', f.size).header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Content-Disposition', `inline; filename="profile-picture.${f.mime === 'image/png' ? 'png' : 'jpg'}"`);
    return new StreamableFile(f.data);
  }

  @Delete('profile-picture') @HttpCode(200) @RateLimit(10, 300)
  @ApiOperation({ summary: 'Remove my profile picture (idempotent)' })
  @ApiOkResponse({ type: MessageDto })
  async removePicture(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    const r = await this.picture.remove(p, ctx);
    return { message: r.removed ? 'Profile picture removed.' : 'There was no profile picture.' };
  }

  // ───────── preferences & privacy ─────────
  @Get('preferences') @RateLimit(120, 60)
  @ApiOperation({ summary: 'My travel preferences' })
  @ApiOkResponse({ type: PreferencesDto })
  prefs(@CurrentUser() p: AuthPrincipal) { return this.profile.getPreferences(p); }

  @Patch('preferences') @RateLimit(30, 60)
  @ApiOperation({ summary: 'Update my preferences', description: 'Supported: language, defaultTripType. A preference never guarantees availability or price. Legally significant consent lives under /me/consents.' })
  @ApiOkResponse({ type: PreferencesDto })
  updatePrefs(@CurrentUser() p: AuthPrincipal, @Body() dto: UpdatePreferencesDto, @ClientCtx() ctx: ClientContext) { return this.profile.updatePreferences(p, dto, ctx); }

  @Get('privacy') @RateLimit(120, 60)
  @ApiOperation({ summary: 'My privacy settings' })
  @ApiOkResponse({ type: PrivacyDto })
  privacy(@CurrentUser() p: AuthPrincipal) { return this.profile.getPrivacy(p); }

  @Patch('privacy') @RateLimit(30, 60)
  @ApiOperation({ summary: 'Update my privacy settings', description: 'marketingOptIn accepts only false (withdrawal; history is preserved). Opting in requires granting the marketing consent document. Transactional/security messages are unaffected.' })
  @ApiOkResponse({ type: PrivacyDto })
  updatePrivacy(@CurrentUser() p: AuthPrincipal, @Body() dto: UpdatePrivacyDto, @ClientCtx() ctx: ClientContext) { return this.profile.updatePrivacy(p, dto, ctx); }

  // ───────── lifecycle ─────────
  @Post('deactivate') @HttpCode(200) @RateLimit(5, 3600) @RequireRecentAuth()
  @ApiOperation({ summary: 'Deactivate my account', description: 'Requires recent authentication (step-up) and confirmation "DEACTIVATE". Refused (409 ACCOUNT_DEACTIVATION_BLOCKED) while bookings are active or refunds/balances are unresolved: bookings are never cancelled silently. Revokes all sessions. Financial and audit records are kept. Only staff can reactivate. After success the access token is revoked, so a repeat call returns 401.' })
  @ApiOkResponse({ type: DeactivationResultDto })
  deactivate(@CurrentUser() p: AuthPrincipal, @Body() dto: DeactivateDto, @ClientCtx() ctx: ClientContext) { return this.lifecycle.deactivate(p, dto.reason, ctx); }

  @Post('deletion-request') @RateLimit(5, 3600) @RequireRecentAuth()
  @ApiOperation({ summary: 'Request account deletion (record only)', description: 'Records one open request (idempotent). Nothing is erased by this phase: erasure depends on retention rules still to be confirmed.' })
  @ApiCreatedResponse({ type: DeletionRequestDto })
  async requestDeletion(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateDeletionRequestDto, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const r = await this.lifecycle.requestDeletion(p, dto.reason, ctx);
    if (!r.created) reply.status(200);
    return r.request;
  }

  @Get('deletion-request') @RateLimit(60, 60)
  @ApiOperation({ summary: 'My latest deletion request (null when none)' })
  @ApiOkResponse({ type: DeletionRequestDto })
  deletion(@CurrentUser() p: AuthPrincipal) { return this.lifecycle.getDeletion(p); }

  @Delete('deletion-request') @HttpCode(200) @RateLimit(5, 3600)
  @ApiOperation({ summary: 'Cancel my open deletion request' })
  @ApiOkResponse({ type: DeletionRequestDto })
  cancelDeletion(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) { return this.lifecycle.cancelDeletion(p, ctx); }
}
