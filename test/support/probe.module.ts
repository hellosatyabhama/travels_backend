import { Controller, Get, Module, Param } from '@nestjs/common';
import { AuthModule } from '../../src/modules/auth/auth.module';
import { AuthorizationService } from '../../src/modules/auth/authorization/authorization.service';
import { CurrentUser, PartnerScoped, Public, RequireAnyPermission, RequireDriverEligibility, RequireMfa, RequirePermissions, RequireRecentAuth, Roles } from '../../src/modules/auth/authorization/decorators';
import type { AuthPrincipal } from '../../src/modules/auth/auth.types';

/** Test-only routes that exercise each guard through the real global guard chain. Never imported by the application. */
@Controller('probe')
class ProbeController {
  constructor(private readonly authz: AuthorizationService) {}
  @Public() @Get('public') pub() { return { ok: true }; }
  @Get('authenticated') any() { return { ok: true }; }
  @RequirePermissions('bookings:read') @Get('perm') perm() { return { ok: true }; }
  @RequireAnyPermission('bookings:read', 'trips:execute') @Get('any-perm') anyPerm() { return { ok: true }; }
  @RequirePermissions('trips:execute') @Get('driver-ops') ops() { return { ok: true }; }
  @RequirePermissions('documents:upload_own') @Get('driver-onboarding') onboarding() { return { ok: true }; }
  @RequireDriverEligibility() @Get('driver-eligible') eligible() { return { ok: true }; }
  @RequireMfa() @Get('mfa') mfa() { return { ok: true }; }
  @RequireRecentAuth(60) @Get('recent') recent() { return { ok: true }; }
  @Roles('SUPPORT') @Get('role-support') role() { return { ok: true }; }
  @PartnerScoped('partnerId', 'partner_fleet:read') @Get('partner/:partnerId') partner(@Param('partnerId') id: string) { return { partnerId: id }; }
  @Get('owned/:ownerId') async owned(@Param('ownerId') ownerId: string, @CurrentUser() p: AuthPrincipal) {
    await this.authz.assertOwnerOrPermission(p, ownerId, 'customers:read');
    return { ok: true };
  }
}

@Module({ imports: [AuthModule], controllers: [ProbeController] })
export class ProbeModule {}
