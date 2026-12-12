import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiExtraModels, ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DataSource } from 'typeorm';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { AuthAuditService } from './audit/auth-audit.service';
import type { AuthPrincipal, ClientContext } from './auth.types';
import { sha256Hex } from './crypto/token.util';
import { AuthenticatedDto, MessageDto } from './dto/common.dto';
import { ChangeEmailDto, ChangePasswordDto, EmailRequestDto, GoogleAuthDto, LoginDto, RefreshDto, RegisterDto, ResetPasswordDto, StepUpDto, TokenDto } from './dto/auth.dto';
import { MeDto, MfaEnrollmentRequiredDto, MfaRequiredDto, StepUpResultDto } from './dto/responses.dto';
import { ClientCtx, CurrentSession, CurrentUser, Public, RequireRecentAuth } from './authorization/decorators';
import { AuthorizationService } from './authorization/authorization.service';
import { EmailVerificationService } from './services/email-verification.service';
import { EmailChangeService } from './services/email-change.service';
import { GoogleAuthService } from './services/google-auth.service';
import { LoginService } from './services/login.service';
import { PasswordRecoveryService } from './services/password-recovery.service';
import { RefreshTokenService } from './services/refresh-token.service';
import { RegistrationService } from './services/registration.service';
import { SessionService } from './services/session.service';
import { StepUpService } from './services/step-up.service';
import { TokenTransport } from './services/token-transport';
import { TokenService } from './tokens/token.service';

const BODY_ERRORS = 'Errors use the standard envelope: 400/422 validation, 401 invalid credentials, 403 forbidden, 409 conflict, 429 rate limited (Retry-After), 503 protection unavailable (fail closed).';

@ApiTags('Authentication')
@ApiExtraModels(AuthenticatedDto, MfaRequiredDto, MfaEnrollmentRequiredDto)
@Controller('auth')
export class AuthController {
  constructor(
    private readonly registration: RegistrationService,
    private readonly login: LoginService,
    private readonly google: GoogleAuthService,
    private readonly refresh: RefreshTokenService,
    private readonly verification: EmailVerificationService,
    private readonly emailChange: EmailChangeService,
    private readonly recovery: PasswordRecoveryService,
    private readonly stepUp: StepUpService,
    private readonly sessions: SessionService,
    private readonly authz: AuthorizationService,
    private readonly transport: TokenTransport,
    private readonly audit: AuthAuditService,
    private readonly ds: DataSource,
    private readonly tokens: TokenService,
  ) {}

  @Public() @RateLimit(20, 60) @Post('customer/register')
  @ApiOperation({ summary: 'Register a customer', description: `Creates the identity, customer profile and CUSTOMER role atomically and signs the user in. Role/approval fields are never accepted. A duplicate email or mobile returns one generic 409. ${BODY_ERRORS}` })
  @ApiCreatedResponse({ type: AuthenticatedDto }) @ApiTooManyRequestsResponse({ description: 'Rate limited' })
  async registerCustomer(@Body() dto: RegisterDto, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.status(201);
    return this.transport.deliver(reply, await this.registration.register({ ...dto, accountType: 'customer' }, ctx), dto.device?.platform);
  }

  @Public() @RateLimit(20, 60) @Post('driver/register')
  @ApiOperation({ summary: 'Register a driver', description: 'Creates the identity and a driver profile in `pending_documents`/`ineligible`. Authentication does not grant operational permissions; only onboarding/account endpoints are usable until an administrator approves the driver.' })
  @ApiCreatedResponse({ type: AuthenticatedDto })
  async registerDriver(@Body() dto: RegisterDto, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.status(201);
    return this.transport.deliver(reply, await this.registration.register({ ...dto, accountType: 'driver' }, ctx), dto.device?.platform);
  }

  @Public() @RateLimit(30, 60) @Post('login') @HttpCode(200)
  @ApiOperation({ summary: 'Sign in with email or mobile and password', description: 'Customers and drivers receive tokens. Staff receive `mfa_required` (restricted challenge token) or `mfa_enrollment_required`; no session exists until MFA completes. Unknown account and wrong password are indistinguishable.' })
  @ApiOkResponse({ description: 'authenticated | mfa_required | mfa_enrollment_required', schema: { oneOf: [{ $ref: '#/components/schemas/AuthenticatedDto' }, { $ref: '#/components/schemas/MfaRequiredDto' }, { $ref: '#/components/schemas/MfaEnrollmentRequiredDto' }] } })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials' })
  async doLogin(@Body() dto: LoginDto, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const result = await this.login.login(dto, ctx);
    return result.status === 'authenticated' ? this.transport.deliver(reply, result, dto.device?.platform) : result;
  }

  @Public() @RateLimit(30, 60) @Post('google') @HttpCode(200)
  @ApiOperation({ summary: 'Sign in / sign up with Google', description: 'Verifies the Google ID token server-side (signature, issuer, audience, expiry). The immutable subject is the identity key. Existing accounts with the same email are NEVER merged: the response is 409 and the user links Google while signed in. Disabled unless configured. Staff and partner accounts cannot use Google.' })
  @ApiOkResponse({ type: AuthenticatedDto })
  async doGoogle(@Body() dto: GoogleAuthDto, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.transport.deliver(reply, await this.google.signIn(dto, ctx), dto.device?.platform);
  }

  @Public() @RateLimit(60, 60) @Post('refresh') @HttpCode(200)
  @ApiOperation({ summary: 'Rotate a refresh token', description: 'Single use, absolute 30 day session lifetime. Reuse of a rotated token outside the 10 s retry window revokes the session. Mobile: send `refreshToken` in the body. Web: HttpOnly cookie + `X-CSRF-Protection: 1` + allowed Origin.' })
  @ApiOkResponse({ description: 'New token pair' })
  async doRefresh(@Body() dto: RefreshDto, @Req() req: FastifyRequest, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const { token, viaCookie } = this.transport.read(req, dto.refreshToken);
    if (!token) throw new UnauthorizedException('Invalid or expired refresh token');
    const r = await this.refresh.rotate(token, ctx);
    return { tokens: this.transport.deliverPair(reply, r.pair, viaCookie) };
  }

  @Public() @RateLimit(60, 60) @Post('logout') @HttpCode(200)
  @ApiOperation({ summary: 'Log out the current session (idempotent)', description: 'Revokes the session and its refresh tokens server-side. Identify the session with the access token or the refresh token. Always returns 200.' })
  @ApiOkResponse({ type: MessageDto })
  async doLogout(@Body() dto: RefreshDto, @Req() req: FastifyRequest, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const sessionId = await this.identifySession(req, dto.refreshToken);
    if (sessionId) {
      await this.ds.transaction(async (m) => {
        const ids = await this.sessions.revoke(m, sessionId.userId, 'logout', { sessionId: sessionId.sessionId });
        if (ids.length) await this.audit.record({ type: 'logout', userId: sessionId.userId, sessionId: sessionId.sessionId, ctx }, m);
      });
    }
    this.transport.clear(reply);
    return { message: 'Logged out.' };
  }

  @ApiBearerAuth() @RateLimit(20, 60) @Post('logout-all') @HttpCode(200)
  @ApiOperation({ summary: 'Revoke every session of the caller' })
  @ApiOkResponse({ type: MessageDto })
  async logoutAll(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const n = await this.ds.transaction(async (m) => {
      const ids = await this.sessions.revoke(m, p.userId, 'logout_all');
      await this.audit.record({ type: 'logout', userId: p.userId, sessionId: p.sessionId, ctx, metadata: { scope: 'all', sessionsRevoked: ids.length } }, m);
      return ids.length;
    });
    this.transport.clear(reply);
    return { message: `Logged out of ${n} session(s).` };
  }

  @ApiBearerAuth() @Get('me')
  @ApiOperation({ summary: 'Current principal and effective permissions (read from the database, not the token)' })
  @ApiOkResponse({ type: MeDto })
  async me(@CurrentUser() p: AuthPrincipal, @CurrentSession() sid: string | null) {
    const permissions = [...(await this.authz.platformPermissions(p.userId, p.accountType))].sort();
    const driver = p.accountType === 'driver' ? await this.authz.driverEligibility(p.userId) : undefined;
    return { userId: p.userId, accountType: p.accountType, permissions, sessionId: sid, mfa: p.mfa, ...(driver ? { driver } : {}) };
  }

  // ───────── email verification ─────────

  @Public() @RateLimit(10, 60) @Post('email/verification/request') @HttpCode(202)
  @ApiOperation({ summary: 'Request an email verification message', description: 'Always answers the same way. Previous tokens are superseded. Resend limits apply per address and IP.' })
  @ApiOkResponse({ type: MessageDto })
  requestVerification(@Body() dto: EmailRequestDto, @ClientCtx() ctx: ClientContext) {
    return this.verification.request(dto.email, ctx);
  }

  @Public() @RateLimit(20, 60) @Post('email/verification/confirm') @HttpCode(200)
  @ApiOperation({ summary: 'Confirm an email address with the emailed token', description: 'Single use, hashed at rest, bound to the address it was issued for.' })
  @ApiOkResponse({ type: MessageDto })
  confirmVerification(@Body() dto: TokenDto, @ClientCtx() ctx: ClientContext) {
    return this.verification.confirm(dto.token, ctx);
  }

  @ApiBearerAuth() @RateLimit(5, 60) @RequireRecentAuth() @Post('email/change/request') @HttpCode(202)
  @ApiOperation({ summary: 'Request an email address change', description: 'Requires recent step-up. A single-use token is sent to the NEW address; the account email, login identity and sessions are unchanged until it is confirmed. A previous pending request is superseded. The response is identical whether or not the address is available. The current verified address is notified.' })
  @ApiOkResponse({ type: MessageDto })
  requestEmailChange(@Body() dto: ChangeEmailDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.emailChange.request(p.userId, p.sessionId!, dto.newEmail, ctx);
  }

  @Public() @RateLimit(20, 60) @Post('email/change/confirm') @HttpCode(200)
  @ApiOperation({ summary: 'Confirm an email address change', description: 'Proves ownership of the new mailbox. Atomically replaces the account email and email login identity, voids other credential tokens and revokes ALL sessions (sign in again). Single use, bound to the account and both addresses. Google identities are never changed.' })
  @ApiOkResponse({ type: MessageDto })
  confirmEmailChange(@Body() dto: TokenDto, @ClientCtx() ctx: ClientContext) {
    return this.emailChange.confirm(dto.token, ctx);
  }

  // ───────── passwords ─────────

  @Public() @RateLimit(10, 60) @Post('password/forgot') @HttpCode(202)
  @ApiOperation({ summary: 'Request a password reset', description: 'Requires a VERIFIED email and an existing password. Google-only accounts and unverified mobile numbers cannot recover. Generic response.' })
  @ApiOkResponse({ type: MessageDto })
  forgot(@Body() dto: EmailRequestDto, @ClientCtx() ctx: ClientContext) {
    return this.recovery.forgot(dto.email, ctx);
  }

  @Public() @RateLimit(20, 60) @Post('password/reset') @HttpCode(200)
  @ApiOperation({ summary: 'Reset a password with the emailed token', description: 'Atomically consumes the token, replaces the password and revokes ALL sessions. Does not sign in (staff MFA is not bypassed).' })
  @ApiOkResponse({ type: MessageDto })
  reset(@Body() dto: ResetPasswordDto, @ClientCtx() ctx: ClientContext) {
    return this.recovery.reset(dto.token, dto.newPassword, ctx);
  }

  @ApiBearerAuth() @RateLimit(10, 60) @Post('password/change') @HttpCode(200)
  @ApiOperation({ summary: 'Change password', description: 'Requires the current password. All OTHER sessions are revoked.' })
  change(@Body() dto: ChangePasswordDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.recovery.change(p.userId, p.sessionId!, dto.currentPassword, dto.newPassword, ctx);
  }

  @ApiBearerAuth() @RateLimit(5, 60) @Post('email/verification/resend') @HttpCode(202)
  @ApiOperation({ summary: 'Resend the verification message for the signed-in user' })
  @ApiOkResponse({ type: MessageDto })
  resend(@CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.verification.requestForUser(p.userId, ctx);
  }

  // ───────── step-up ─────────

  @ApiBearerAuth() @RateLimit(10, 60) @Post('step-up') @HttpCode(200)
  @ApiOperation({ summary: 'Prove recent authentication', description: 'Staff: TOTP or recovery code. Password users: password. Google-only users: fresh Google ID token. Valid for 5 minutes on this session; required for identity changes, MFA/role administration.' })
  @ApiOkResponse({ type: StepUpResultDto })
  doStepUp(@Body() dto: StepUpDto, @CurrentUser() p: AuthPrincipal, @ClientCtx() ctx: ClientContext) {
    return this.stepUp.verify(p, dto, ctx);
  }

  /** Resolves the session to revoke from a bearer token or refresh token without ever throwing (idempotent logout). */
  private async identifySession(req: FastifyRequest, refreshBody?: string): Promise<{ userId: string; sessionId: string } | null> {
    try {
      const { token } = this.transport.read(req, refreshBody);
      if (token) {
        const r = (await this.ds.query(`SELECT s.id, s.user_id FROM refresh_tokens t JOIN user_sessions s ON s.id = t.session_id WHERE t.token_hash = $1`, [sha256Hex(token)]))[0];
        if (r) return { userId: r.user_id, sessionId: r.id };
      }
      const header = req.headers.authorization;
      if (typeof header === 'string' && header.startsWith('Bearer ')) {
        const t = await this.tokens.verify(header.slice(7), 'access');
        return { userId: t.sub, sessionId: t.sid! };
      }
    } catch {
      /* idempotent: an unidentifiable caller is simply "already logged out" */
    }
    return null;
  }
}
