import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { AuthConfig } from '../../auth.config';
import { AuthAuditService } from '../../audit/auth-audit.service';
import { SessionService } from '../../services/session.service';
import { TokenService } from '../../tokens/token.service';
import { getRequestId } from '../../../../common/utils/request-id.util';
import type { AuthPrincipal, TokenPurpose } from '../../auth.types';
import type { UserAccountType, UserStatus } from '../../../users/enums/users.enum';
import { AuthorizationService } from '../authorization.service';
import { PartnerAccessService } from '../partner-access.service';
import {
  ANY_PERMISSIONS_KEY, ASSURANCE_KEY, DRIVER_ELIGIBLE_KEY, IS_PUBLIC_KEY, PARTNER_KEY, PERMISSIONS_KEY, PURPOSE_KEY, RECENT_AUTH_KEY, ROLES_KEY, principalOf,
} from '../decorators';
import { DataSource } from 'typeorm';

const get = <T>(r: Reflector, key: string, ctx: ExecutionContext) => r.getAllAndOverride<T>(key, [ctx.getHandler(), ctx.getClass()]);
const isHttp = (ctx: ExecutionContext) => ctx.getType() === 'http';

/**
 * Guard execution order (registered as global APP_GUARDs in AuthModule, after the global rate limiter):
 *   1 JwtAuthGuard           authenticate (401), load session + user
 *   2 AccountStatusGuard     account must be active (403)
 *   3 AssuranceGuard         @RequireMfa (403)
 *   4 RolesGuard             @Roles
 *   5 PermissionsGuard       @RequirePermissions / @RequireAnyPermission
 *   6 PartnerScopeGuard      @PartnerScoped
 *   7 DriverEligibilityGuard @RequireDriverEligibility
 *   8 RecentAuthGuard        @RequireRecentAuth
 * Each guard is a no-op unless its decorator is present, except 1 and 2 (deny by default).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!isHttp(ctx)) return true;
    if (get<boolean>(this.reflector, IS_PUBLIC_KEY, ctx)) return true;
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !/^Bearer [A-Za-z0-9._-]+$/.test(header) || header.length > 4200) throw new UnauthorizedException('Authentication required');
    const purpose = get<TokenPurpose>(this.reflector, PURPOSE_KEY, ctx) ?? 'access';
    const t = await this.tokens.verify(header.slice(7), purpose);

    if (purpose !== 'access') {
      const u = (await this.ds.query(`SELECT account_type, status FROM users WHERE id = $1 AND deleted_at IS NULL`, [t.sub]))[0];
      if (!u) throw new UnauthorizedException('Invalid or expired token');
      this.attach(req, { userId: t.sub, sessionId: null, tokenId: t.jti, purpose, accountType: u.account_type, status: u.status, amr: [], mfa: false, session: null });
      return true;
    }

    const s = await this.sessions.loadForAccess(t.sid!, t.sub);
    // Revocation policy: checked on EVERY request, so logout / password reset / admin revoke / suspension apply at once.
    if (!s || s.revoked_at || new Date(s.expires_at) <= new Date() || s.deleted_at) throw new UnauthorizedException('Invalid or expired token');
    if (s.account_type === 'staff' && this.cfg.staffMfaRequired && !s.mfa_verified_at) throw new UnauthorizedException('Invalid or expired token');
    this.attach(req, {
      userId: t.sub, sessionId: t.sid!, tokenId: t.jti, purpose, accountType: s.account_type as UserAccountType, status: s.status as UserStatus, amr: t.amr, mfa: !!s.mfa_verified_at,
      session: { createdAt: s.created_at, expiresAt: s.expires_at, stepUpVerifiedAt: s.step_up_verified_at, mfaVerifiedAt: s.mfa_verified_at, platform: s.platform, deviceId: s.device_id },
    });
    await this.sessions.touch(t.sid!, s.last_activity_at);
    return true;
  }

  private attach(req: FastifyRequest, p: AuthPrincipal) {
    (req as unknown as { auth: AuthPrincipal }).auth = p;
  }
}

@Injectable()
export class AccountStatusGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    if (!isHttp(ctx)) return true;
    const p = principalOf(ctx.switchToHttp().getRequest<FastifyRequest>());
    if (!p) return true; // public route
    if (p.status !== 'active') throw new ForbiddenException('This account is not active. Contact support.');
    return true;
  }
}

@Injectable()
export class AssuranceGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    if (!isHttp(ctx)) return true;
    if (!get<string>(this.reflector, ASSURANCE_KEY, ctx)) return true;
    const p = principalOf(ctx.switchToHttp().getRequest<FastifyRequest>());
    if (!p?.mfa) throw new ForbiddenException('Multi-factor authentication is required');
    return true;
  }
}

abstract class DenyingGuard {
  constructor(protected readonly audit: AuthAuditService) {}
  protected async deny(ctx: ExecutionContext, reason: string): Promise<never> {
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const p = principalOf(req);
    await this.audit.record({
      type: 'authorization_denied', userId: p?.userId ?? null, sessionId: p?.sessionId ?? null,
      ctx: { ip: req.ip ?? null, userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null, requestId: getRequestId(req) },
      failureReason: reason, metadata: { route: req.routeOptions?.url ?? 'unknown', method: req.method },
    });
    throw new ForbiddenException('Insufficient permissions');
  }
}

@Injectable()
export class RolesGuard extends DenyingGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly authz: AuthorizationService, audit: AuthAuditService) { super(audit); }
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!isHttp(ctx)) return true;
    const roles = get<string[]>(this.reflector, ROLES_KEY, ctx);
    if (!roles?.length) return true;
    const p = principalOf(ctx.switchToHttp().getRequest<FastifyRequest>());
    if (!p) return this.deny(ctx, 'no_principal');
    const have = await this.authz.roleCodes(p.userId);
    return roles.some((r) => have.has(r)) ? true : this.deny(ctx, 'role_required');
  }
}

@Injectable()
export class PermissionsGuard extends DenyingGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly authz: AuthorizationService, audit: AuthAuditService) { super(audit); }
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!isHttp(ctx)) return true;
    const all = get<string[]>(this.reflector, PERMISSIONS_KEY, ctx);
    const any = get<string[]>(this.reflector, ANY_PERMISSIONS_KEY, ctx);
    if (!all?.length && !any?.length) return true;
    const p = principalOf(ctx.switchToHttp().getRequest<FastifyRequest>());
    if (!p) return this.deny(ctx, 'no_principal');
    const have = await this.authz.platformPermissions(p.userId, p.accountType);
    if (all?.length && !all.every((x) => have.has(x))) return this.deny(ctx, 'permission_required');
    if (any?.length && !any.some((x) => have.has(x))) return this.deny(ctx, 'permission_required');
    return true;
  }
}

@Injectable()
export class PartnerScopeGuard extends DenyingGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly partners: PartnerAccessService, audit: AuthAuditService) { super(audit); }
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!isHttp(ctx)) return true;
    const meta = get<{ param: string; permissions: string[] }>(this.reflector, PARTNER_KEY, ctx);
    if (!meta) return true;
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const p = principalOf(req);
    if (!p) return this.deny(ctx, 'no_principal');
    const partnerId = (req.params as Record<string, string> | undefined)?.[meta.param];
    try {
      const pc = await this.partners.resolve(p, String(partnerId ?? ''), meta.permissions);
      (req as unknown as { partner?: unknown }).partner = pc;
      return true;
    } catch {
      return this.deny(ctx, 'partner_scope_denied');
    }
  }
}

@Injectable()
export class DriverEligibilityGuard extends DenyingGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly authz: AuthorizationService, audit: AuthAuditService) { super(audit); }
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!isHttp(ctx)) return true;
    if (!get<boolean>(this.reflector, DRIVER_ELIGIBLE_KEY, ctx)) return true;
    const p = principalOf(ctx.switchToHttp().getRequest<FastifyRequest>());
    if (!p || p.accountType !== 'driver') return this.deny(ctx, 'driver_required');
    return (await this.authz.driverEligibility(p.userId)).eligible ? true : this.deny(ctx, 'driver_not_eligible');
  }
}

@Injectable()
export class RecentAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly cfg: AuthConfig) {}
  canActivate(ctx: ExecutionContext): boolean {
    if (!isHttp(ctx)) return true;
    const meta = get<number | boolean>(this.reflector, RECENT_AUTH_KEY, ctx);
    if (!meta) return true;
    const p = principalOf(ctx.switchToHttp().getRequest<FastifyRequest>());
    const window = (typeof meta === 'number' ? meta : this.cfg.stepUpWindowSeconds) * 1000;
    const last = p?.session ? Math.max(p.session.createdAt.getTime(), p.session.stepUpVerifiedAt?.getTime() ?? 0) : 0;
    if (!last || Date.now() - last > window) {
      throw new ForbiddenException({ message: 'Recent authentication required. Verify again and retry.', code: 'STEP_UP_REQUIRED' } as never);
    }
    return true;
  }
}
