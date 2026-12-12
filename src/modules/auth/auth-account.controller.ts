import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { DataSource } from 'typeorm';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { AuthAuditService } from './audit/auth-audit.service';
import type { AuthPrincipal, ClientContext } from './auth.types';
import { AdminMfaResetDto, AdminMobileVerifyDto, AdminRoleDto, GoogleLinkDto, MfaChallengeVerifyDto, MfaConfirmDto, MobileClaimDto, SetPasswordDto } from './dto/auth.dto';
import { AuthenticatedDto } from './dto/common.dto';
import { IdentitiesDto, MfaStatusDto, RecoveryCodesDto, SessionDto, TotpSetupDto } from './dto/responses.dto';
import { AuthPurpose, ClientCtx, CurrentSession, CurrentUser, Public, RequireMfa, RequirePermissions, RequireRecentAuth } from './authorization/decorators';
import { AdminAccountService } from './services/admin-account.service';
import { IdentityService } from './services/identity.service';
import { MfaService } from './services/mfa.service';
import { SessionService } from './services/session.service';
import { TokenTransport } from './services/token-transport';

@ApiTags('Sessions')
@ApiBearerAuth()
@Controller('auth/sessions')
export class SessionsAuthController {
  constructor(private readonly sessions: SessionService, private readonly ds: DataSource, private readonly audit: AuthAuditService) {}

  @Get()
  @ApiOperation({ summary: 'List my active sessions', description: 'Users see only their own sessions. `current` marks the calling session. Device ids are client-asserted metadata, not device binding.' })
  @ApiOkResponse({ type: [SessionDto] })
  list(@CurrentUser() p: AuthPrincipal) {
    return this.sessions.list(p.userId, p.sessionId);
  }

  @Get('current')
  @ApiOperation({ summary: 'The calling session' })
  @ApiOkResponse({ type: SessionDto })
  current(@CurrentUser() p: AuthPrincipal) {
    return this.sessions.get(p.userId, p.sessionId!, p.sessionId);
  }

  // Declared before ':sessionId' so "others" is not captured as an id.
  @Delete('others') @HttpCode(200) @RateLimit(20, 60)
  @ApiOperation({ summary: 'Revoke every session except the current one' })
  async revokeOthers(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.ds.transaction(async (m) => {
      const ids = await this.sessions.revoke(m, p.userId, 'logout_all', { exceptSessionId: p.sessionId! });
      await this.audit.record({ type: 'session_revoked', userId: p.userId, sessionId: p.sessionId, ctx, metadata: { scope: 'others', count: ids.length } }, m);
      return { revoked: ids.length };
    });
  }

  @Delete(':sessionId') @HttpCode(200) @RateLimit(30, 60)
  @ApiOperation({ summary: 'Revoke one of my sessions', description: 'Another user\'s session id returns 404 (existence is not disclosed). Refresh tokens of the session are revoked in the same transaction.' })
  async revoke(@Param('sessionId', ParseUUIDPipe) sessionId: string, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    await this.sessions.assertOwned(p.userId, sessionId);
    return this.ds.transaction(async (m) => {
      const ids = await this.sessions.revoke(m, p.userId, 'logout', { sessionId });
      if (ids.length) await this.audit.record({ type: 'session_revoked', userId: p.userId, sessionId, ctx, metadata: { scope: 'single', byCurrent: sessionId === p.sessionId } }, m);
      return { revoked: ids.length };
    });
  }
}

@ApiTags('Identities')
@ApiBearerAuth()
@Controller('auth/identities')
export class IdentitiesController {
  constructor(private readonly identities: IdentityService) {}

  @Get()
  @ApiOperation({ summary: 'Sign-in methods, email and mobile ownership state', description: 'Distinguishes claimed vs verified mobile, whether it is a login identifier, and that it is never used for recovery.' })
  @ApiOkResponse({ type: IdentitiesDto })
  list(@CurrentUser() p: AuthPrincipal) {
    return this.identities.list(p.userId);
  }

  @Post('google/link') @HttpCode(200) @RateLimit(10, 60) @RequireRecentAuth()
  @ApiOperation({ summary: 'Link a Google account', description: 'Authenticated, recent step-up required. The Google subject must not belong to another user. Never merges accounts by email.' })
  @ApiOkResponse({ type: IdentitiesDto })
  link(@Body() dto: GoogleLinkDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.identities.linkGoogle(p.userId, p.accountType, dto.idToken, ctx, p.sessionId!);
  }

  @Delete('google') @RateLimit(10, 60) @RequireRecentAuth()
  @ApiOperation({ summary: 'Unlink Google', description: 'Refused when it would remove the last usable sign-in method.' })
  @ApiOkResponse({ type: IdentitiesDto })
  unlink(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.identities.unlinkGoogle(p.userId, ctx, p.sessionId!);
  }

  @Post('password/set') @HttpCode(200) @RateLimit(10, 60) @RequireRecentAuth()
  @ApiOperation({ summary: 'Add a password to a Google-only account', description: 'Requires a fresh Google step-up (POST /auth/step-up with idToken).' })
  @ApiOkResponse({ type: IdentitiesDto })
  setPassword(@Body() dto: SetPasswordDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.identities.setPassword(p.userId, p.sessionId!, dto.newPassword, ctx);
  }

  @Post('mobile') @HttpCode(200) @RateLimit(10, 60) @RequireRecentAuth()
  @ApiOperation({ summary: 'Claim a mobile number (unverified)', description: 'Creates an UNVERIFIED claim usable as a login identifier with a password. No SMS verification exists; verification is support-assisted. Numbers already held by anyone return a generic 409.' })
  @ApiOkResponse({ type: IdentitiesDto })
  claimMobile(@Body() dto: MobileClaimDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.identities.claimMobile(p.userId, dto.mobile, ctx, p.sessionId!);
  }

  @Delete('mobile') @RateLimit(10, 60) @RequireRecentAuth()
  @ApiOperation({ summary: 'Release my unverified mobile claim' })
  @ApiOkResponse({ type: IdentitiesDto })
  releaseMobile(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.identities.releaseMobile(p.userId, ctx, p.sessionId!);
  }
}

@ApiTags('MFA')
@Controller('auth/mfa')
export class MfaController {
  constructor(private readonly mfa: MfaService, private readonly transport: TokenTransport) {}

  @ApiBearerAuth() @AuthPurpose('mfa_enrollment') @RateLimit(10, 60) @Post('totp/setup') @HttpCode(200)
  @ApiOperation({ summary: 'Start TOTP enrolment (restricted enrolment token)', description: 'Authorised only by the `mfa_enrollment` token returned from login. Returns the secret and QR code ONCE.' })
  @ApiOkResponse({ type: TotpSetupDto })
  setup(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.mfa.setup(p.userId, p.accountType, ctx);
  }

  @ApiBearerAuth() @AuthPurpose('mfa_enrollment') @RateLimit(10, 60) @Post('totp/confirm') @HttpCode(200)
  @ApiOperation({ summary: 'Confirm enrolment and receive the first session + recovery codes', description: 'The six digit code activates TOTP. Recovery codes are displayed once.' })
  @ApiOkResponse({ description: 'authenticated session plus one-time recovery codes' })
  async confirm(@Body() dto: MfaConfirmDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const r = await this.mfa.confirm(p, dto.code, ctx);
    return this.transport.deliver(reply, r, undefined);
  }

  @Public() @RateLimit(30, 60) @Post('challenge/verify') @HttpCode(200)
  @ApiOperation({ summary: 'Complete staff sign-in with TOTP or a recovery code', description: 'Single-use challenge, 5 attempts, replay-protected time steps. The challenge token authorises nothing else.' })
  @ApiOkResponse({ type: AuthenticatedDto })
  async verify(@Body() dto: MfaChallengeVerifyDto, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.transport.deliver(reply, await this.mfa.verifyChallenge(dto, ctx), undefined);
  }

  @ApiBearerAuth() @Get('status')
  @ApiOperation({ summary: 'MFA enrolment status (never returns the secret)' })
  @ApiOkResponse({ type: MfaStatusDto })
  status(@CurrentUser() p: AuthPrincipal) {
    return this.mfa.status(p.userId);
  }

  @ApiBearerAuth() @RequireMfa() @RequireRecentAuth() @RateLimit(5, 60) @Post('recovery-codes/regenerate') @HttpCode(200)
  @ApiOperation({ summary: 'Regenerate recovery codes', description: 'Requires a recent TOTP step-up. All previous codes are invalidated.' })
  @ApiOkResponse({ type: RecoveryCodesDto })
  async regenerate(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return { recoveryCodes: await this.mfa.regenerateRecoveryCodes(p.userId, ctx, p.sessionId) };
  }
}

@ApiTags('Administration')
@ApiBearerAuth()
@Controller('admin')
export class AdminAuthController {
  constructor(private readonly mfa: MfaService, private readonly admin: AdminAccountService) {}

  @Post('users/:userId/mfa/reset') @HttpCode(200) @RateLimit(10, 60)
  @RequirePermissions('users:update') @RequireMfa() @RequireRecentAuth(300)
  @ApiOperation({ summary: 'Administrator-assisted MFA reset', description: 'Requires `users:update`, an MFA session and a fresh TOTP step-up. Disables the target\'s TOTP, deletes recovery codes, revokes their sessions, records an append-only reset event. Administrators cannot reset themselves; there is no password-only path.' })
  async resetMfa(@Param('userId', ParseUUIDPipe) userId: string, @Body() dto: AdminMfaResetDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    await this.mfa.adminReset(p.userId, userId, dto.reason, ctx);
    return { message: 'MFA reset. The user must enrol again at next sign-in.' };
  }

  @Post('users/:userId/roles') @HttpCode(200) @RateLimit(20, 60)
  @RequirePermissions('users:assign_roles') @RequireMfa() @RequireRecentAuth(300)
  @ApiOperation({ summary: 'Grant a platform role', description: 'Requires `users:assign_roles` (SUPER_ADMIN), MFA and step-up. Cannot target yourself; role/account-type compatibility is enforced in service and database.' })
  async grant(@Param('userId', ParseUUIDPipe) userId: string, @Body() dto: AdminRoleDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    await this.admin.grantRole(p.userId, userId, dto.roleCode, ctx);
    return { message: 'Role granted.' };
  }

  @Delete('users/:userId/roles/:roleCode') @HttpCode(200) @RateLimit(20, 60)
  @RequirePermissions('users:assign_roles') @RequireMfa() @RequireRecentAuth(300)
  @ApiOperation({ summary: 'Revoke a platform role' })
  async revoke(@Param('userId', ParseUUIDPipe) userId: string, @Param('roleCode') roleCode: string, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    await this.admin.revokeRole(p.userId, userId, roleCode, ctx);
    return { message: 'Role revoked.' };
  }

  @Post('mobile-ownership/verify') @HttpCode(200) @RateLimit(10, 60)
  @RequirePermissions('users:update') @RequireMfa() @RequireRecentAuth(300)
  @ApiOperation({ summary: 'Record support-verified mobile ownership', description: 'Marks the number `admin_verified` and releases an UNVERIFIED squatter\'s claim. A verified holder is never displaced.' })
  verifyMobile(@Body() dto: AdminMobileVerifyDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.admin.verifyMobileOwnership(p.userId, dto.userId, dto.mobile, dto.evidence, ctx);
  }
}
