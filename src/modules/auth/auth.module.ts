import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserMfa, MfaRecoveryCode, MfaResetEvent, AuthenticationEvent } from './entities';
import { AuthController } from './auth.controller';
import { AdminAuthController, IdentitiesController, MfaController, SessionsAuthController } from './auth-account.controller';
import { AuthConfig } from './auth.config';
import { AuthAuditService } from './audit/auth-audit.service';
import { SecretBoxService } from './crypto/secret-box.service';
import { AuthorizationService } from './authorization/authorization.service';
import { PartnerAccessService } from './authorization/partner-access.service';
import {
  AccountStatusGuard, AssuranceGuard, DriverEligibilityGuard, JwtAuthGuard, PartnerScopeGuard, PermissionsGuard, RecentAuthGuard, RolesGuard,
} from './authorization/guards/auth.guards';
import { GoogleIdentityVerifier, GoogleLibraryVerifier } from './google/google-verifier';
import { AuthMailProcessor, AuthMailQueue } from './mail/auth-mail.service';
import { CaptureMailer, Mailer, SmtpMailer } from './mail/mailer';
import { PasswordService } from './password/password.service';
import { AccountService } from './services/account.service';
import { AdminAccountService } from './services/admin-account.service';
import { AuthRateLimiter } from './services/auth-rate-limiter.service';
import { EmailVerificationService } from './services/email-verification.service';
import { EmailChangeService } from './services/email-change.service';
import { GoogleAuthService } from './services/google-auth.service';
import { IdentityService } from './services/identity.service';
import { LoginService } from './services/login.service';
import { MfaService } from './services/mfa.service';
import { PasswordRecoveryService } from './services/password-recovery.service';
import { RefreshTokenService } from './services/refresh-token.service';
import { RegistrationService } from './services/registration.service';
import { SessionService } from './services/session.service';
import { StepUpService } from './services/step-up.service';
import { TokenTransport } from './services/token-transport';
import { JwtKeyService } from './tokens/jwt-key.service';
import { TokenService } from './tokens/token.service';

// @db-gen:manual - hand-maintained (generator only verifies the entity list below).
@Module({
  imports: [TypeOrmModule.forFeature([UserMfa, MfaRecoveryCode, MfaResetEvent, AuthenticationEvent]), JwtModule.register({})],
  exports: [TypeOrmModule, AuthConfig, TokenService, AuthorizationService, PartnerAccessService, AuthAuditService, PasswordService, SessionService, AccountService, SecretBoxService, AuthMailQueue],
  controllers: [AuthController, SessionsAuthController, IdentitiesController, MfaController, AdminAuthController],
  providers: [
    AuthConfig, SecretBoxService, JwtKeyService, TokenService, PasswordService, AuthAuditService, AuthRateLimiter,
    AccountService, SessionService, RefreshTokenService, RegistrationService, LoginService, GoogleAuthService, EmailVerificationService, EmailChangeService,
    PasswordRecoveryService, IdentityService, MfaService, StepUpService, AdminAccountService, AuthorizationService, PartnerAccessService,
    TokenTransport, AuthMailQueue, AuthMailProcessor,
    { provide: GoogleIdentityVerifier, useClass: GoogleLibraryVerifier },
    { provide: Mailer, inject: [ConfigService], useFactory: (c: ConfigService) => (c.get<string>('SMTP_HOST') ? new SmtpMailer(c) : new CaptureMailer()) },
    // Global guard chain. Order matters (see auth.guards.ts): authenticate → status → assurance → role → permission → partner → driver → recent auth.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AccountStatusGuard },
    { provide: APP_GUARD, useClass: AssuranceGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: PartnerScopeGuard },
    { provide: APP_GUARD, useClass: DriverEligibilityGuard },
    { provide: APP_GUARD, useClass: RecentAuthGuard },
  ],
})
export class AuthModule {}
