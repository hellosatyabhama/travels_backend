import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { getRequestId } from '../../../../common/utils/request-id.util';
import type { AuthPrincipal, ClientContext, TokenPurpose } from '../../auth.types';

export const IS_PUBLIC_KEY = 'auth:public';
export const ROLES_KEY = 'auth:roles';
export const PERMISSIONS_KEY = 'auth:permissions';
export const ANY_PERMISSIONS_KEY = 'auth:any-permissions';
export const ASSURANCE_KEY = 'auth:assurance';
export const RECENT_AUTH_KEY = 'auth:recent';
export const DRIVER_ELIGIBLE_KEY = 'auth:driver-eligible';
export const PURPOSE_KEY = 'auth:purpose';
export const PARTNER_KEY = 'auth:partner';

/** Explicitly opts a route out of authentication (deny-by-default otherwise). Rate limiting still applies. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
/** Prefer permissions over role names. Roles are for coarse, account-level gates only. */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
/** The caller must hold ALL listed permissions (resolved from the database per request). */
export const RequirePermissions = (...permissions: string[]) => SetMetadata(PERMISSIONS_KEY, permissions);
export const RequireAnyPermission = (...permissions: string[]) => SetMetadata(ANY_PERMISSIONS_KEY, permissions);
/** The session must have completed a second factor. */
export const RequireMfa = () => SetMetadata(ASSURANCE_KEY, 'mfa');
/** The session must have authenticated / stepped up within `seconds` (default AUTH_STEP_UP_WINDOW_SECONDS). */
export const RequireRecentAuth = (seconds?: number) => SetMetadata(RECENT_AUTH_KEY, seconds ?? true);
/** Driver must be approved AND eligible (authentication alone is not operational eligibility). */
export const RequireDriverEligibility = () => SetMetadata(DRIVER_ELIGIBLE_KEY, true);
/** Restricts a route to a non-access token purpose, e.g. mfa_enrollment. Access tokens are then rejected. */
export const AuthPurpose = (purpose: TokenPurpose) => SetMetadata(PURPOSE_KEY, purpose);
/** Partner-scoped route: the partner id comes from the named ROUTE parameter (never the body/query). */
export const PartnerScoped = (param: string, ...permissions: string[]) => SetMetadata(PARTNER_KEY, { param, permissions });

export const principalOf = (req: FastifyRequest): AuthPrincipal | undefined => (req as unknown as { auth?: AuthPrincipal }).auth;

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthPrincipal => {
  const p = principalOf(ctx.switchToHttp().getRequest<FastifyRequest>());
  if (!p) throw new Error('CurrentUser used on a route without authentication');
  return p;
});

export const CurrentSession = createParamDecorator((_: unknown, ctx: ExecutionContext): string | null => principalOf(ctx.switchToHttp().getRequest<FastifyRequest>())?.sessionId ?? null);

export const ClientCtx = createParamDecorator((_: unknown, ctx: ExecutionContext): ClientContext => {
  const req = ctx.switchToHttp().getRequest<FastifyRequest>();
  const ua = req.headers['user-agent'];
  return { ip: req.ip ?? null, userAgent: typeof ua === 'string' ? ua.slice(0, 300) : null, requestId: getRequestId(req) };
});
