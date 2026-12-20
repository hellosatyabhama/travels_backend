import { applyDecorators } from '@nestjs/common';
import { ApiDefaultResponse, ApiExtension, ApiForbiddenResponse, ApiSchema, ApiUnauthorizedResponse, ApiUnprocessableEntityResponse } from '@nestjs/swagger';
export { paged, page } from '../dispatch/dispatch-dto-support';

/** What the generated OpenAPI document says about a finance operation: the permission, the step-up requirement and the feature flag that must be on. */
/** The documented shape of a finance resource whose fields are listed in docs/finance/finance-api-inventory.md (money as JSON integers of minor units, identifiers as UUIDs). */
@ApiSchema({ description: 'A finance resource. Field-level documentation: docs/finance/finance-api-inventory.md. Amounts are JSON integers of minor units (paise), within +-10^15; exactness is enforced at the API boundary.' })
export class FinanceObject {}

export const FinanceDoc = (permission: string | null, o: { stepUp?: boolean; flag?: string; scope?: string } = {}) => applyDecorators(
  ApiExtension('x-required-permission', permission ?? 'authenticated (own data only)'),
  ApiExtension('x-step-up', !!o.stepUp), ApiExtension('x-feature-flag', o.flag ?? null), ApiExtension('x-ownership', o.scope ?? 'staff (permission-gated)'),
  ApiDefaultResponse({ description: 'Success: 201 for a creation, otherwise 200. Failures use the standard error envelope (400 validation, 404 not found or not yours, 409 state conflict, 422 blocked by a missing policy or disabled feature).' }),
  ApiUnauthorizedResponse({ description: 'Missing, invalid or expired bearer token.' }),
  ...(permission ? [ApiForbiddenResponse({ description: `Requires the permission ${permission}${o.stepUp ? ' and a recent authentication (step-up)' : ''}.` })] : []),
  ...(o.flag ? [ApiUnprocessableEntityResponse({ description: `Blocked with a stable code while ${o.flag} is off or a required policy parameter is not configured.` })] : []),
);
export const rid = (req: { id?: string }) => (typeof req.id === 'string' ? req.id.slice(0, 100) : null);
