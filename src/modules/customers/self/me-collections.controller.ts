import { Body, Controller, Delete, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, Public, RequirePermissions } from '../../auth/authorization/decorators';
import { MessageDto } from '../../auth/dto/common.dto';
import {
  AcceptLegalDto, AddressDto, ConsentDto, ConsentListDto, CreateAddressDto, CreateEmergencyContactDto, EmergencyContactDto, GrantConsentDto,
  LegalDocumentDto, LegalDocumentListDto, UpdateAddressDto, UpdateEmergencyContactDto,
} from '../dto/customer.dto';
import { CustomerAddressService } from './customer-address.service';
import { CustomerConsentService } from './customer-consent.service';
import { EmergencyContactService } from './emergency-contact.service';

const DOC_TYPES = ['terms_and_conditions', 'privacy_policy', 'cancellation_refund_policy', 'marketing_consent', 'location_consent'] as const;
type DocType = (typeof DOC_TYPES)[number];

@ApiTags('Customer addresses')
@ApiBearerAuth()
@RequirePermissions('profile:manage')
@Controller('me/addresses')
export class MeAddressesController {
  constructor(private readonly addresses: CustomerAddressService) {}

  @Get() @RateLimit(120, 60)
  @ApiOperation({ summary: 'List my saved addresses', description: 'Default first, then newest. Only my own addresses are ever returned.' })
  @ApiOkResponse({ type: [AddressDto] })
  list(@CurrentUser() p: AuthPrincipal) { return this.addresses.list(p); }

  @Post() @RateLimit(30, 60)
  @ApiOperation({ summary: 'Save an address', description: 'Coordinates are WGS 84 (SRID 4326): latitude -90..90, longitude -180..180. They are client supplied and flagged coordinatesVerified=false. The first address becomes the default; isDefault=true moves the default. Max 20 addresses; exact duplicates are rejected.' })
  @ApiCreatedResponse({ type: AddressDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateAddressDto, @ClientCtx() ctx: ClientContext) { return this.addresses.create(p, dto, ctx); }

  @Get(':addressId') @RateLimit(120, 60)
  @ApiOperation({ summary: 'Get one saved address', description: "Someone else's address id returns 404, indistinguishable from a missing one." })
  @ApiOkResponse({ type: AddressDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('addressId', ParseUUIDPipe) id: string) { return this.addresses.get(p, id); }

  @Patch(':addressId/default') @RateLimit(30, 60)
  @ApiOperation({ summary: 'Make an address my default (idempotent)' })
  @ApiOkResponse({ type: AddressDto })
  setDefault(@CurrentUser() p: AuthPrincipal, @Param('addressId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.addresses.setDefault(p, id, ctx); }

  @Patch(':addressId') @RateLimit(30, 60)
  @ApiOperation({ summary: 'Update a saved address', description: 'Partial update. latitude and longitude go together. The default flag is changed only via /default. Past bookings keep their own address snapshot.' })
  @ApiOkResponse({ type: AddressDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('addressId', ParseUUIDPipe) id: string, @Body() dto: UpdateAddressDto, @ClientCtx() ctx: ClientContext) { return this.addresses.update(p, id, dto, ctx); }

  @Delete(':addressId') @HttpCode(200) @RateLimit(30, 60)
  @ApiOperation({ summary: 'Delete a saved address', description: 'Soft delete. Deleting the default promotes the most recently created remaining address.' })
  @ApiOkResponse({ type: MessageDto })
  async remove(@CurrentUser() p: AuthPrincipal, @Param('addressId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) {
    const r = await this.addresses.remove(p, id, ctx);
    return { message: r.promotedAddressId ? 'Address deleted; another address is now the default.' : 'Address deleted.' };
  }
}

@ApiTags('Customer emergency contacts')
@ApiBearerAuth()
@RequirePermissions('profile:manage')
@Controller('me/emergency-contacts')
export class MeEmergencyContactsController {
  constructor(private readonly contacts: EmergencyContactService) {}

  @Get() @RateLimit(120, 60)
  @ApiOperation({ summary: 'List my emergency contacts', description: 'Private to me. Contacts are unverified and are never notified automatically in this phase.' })
  @ApiOkResponse({ type: [EmergencyContactDto] })
  list(@CurrentUser() p: AuthPrincipal) { return this.contacts.list(p); }

  @Post() @RateLimit(20, 60)
  @ApiOperation({ summary: 'Add an emergency contact', description: 'Phone is normalised to E.164. Max 5. The first contact is primary.' })
  @ApiCreatedResponse({ type: EmergencyContactDto })
  create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateEmergencyContactDto, @ClientCtx() ctx: ClientContext) { return this.contacts.create(p, dto, ctx); }

  @Patch(':contactId') @RateLimit(30, 60)
  @ApiOperation({ summary: 'Update an emergency contact', description: 'isPrimary accepts only true (promotion).' })
  @ApiOkResponse({ type: EmergencyContactDto })
  update(@CurrentUser() p: AuthPrincipal, @Param('contactId', ParseUUIDPipe) id: string, @Body() dto: UpdateEmergencyContactDto, @ClientCtx() ctx: ClientContext) { return this.contacts.update(p, id, dto, ctx); }

  @Delete(':contactId') @HttpCode(200) @RateLimit(20, 60)
  @ApiOperation({ summary: 'Remove an emergency contact', description: 'Removing the primary promotes the oldest remaining contact.' })
  @ApiOkResponse({ type: MessageDto })
  async remove(@CurrentUser() p: AuthPrincipal, @Param('contactId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) {
    await this.contacts.remove(p, id, ctx);
    return { message: 'Emergency contact removed.' };
  }
}

@ApiTags('Customer consent')
@ApiBearerAuth()
@RequirePermissions('profile:manage')
@Controller('me')
export class MeConsentController {
  constructor(private readonly consent: CustomerConsentService) {}

  @Get('consents') @RateLimit(120, 60)
  @ApiOperation({ summary: 'My optional consents and withdrawal handles', description: 'items = latest state per document (granted/withdrawn). pending = published documents I have not granted; not responding is never consent.' })
  @ApiOkResponse({ type: ConsentListDto })
  consents(@CurrentUser() p: AuthPrincipal) { return this.consent.list(p, 'optional'); }

  @Post('consents') @RateLimit(20, 60)
  @ApiOperation({ summary: 'Grant an optional consent', description: 'The document must be currently published (marketing_consent, location_consent). 201 on first grant, 200 when already granted (idempotent). 409 LEGAL_DOCUMENT_SUPERSEDED / 422 LEGAL_DOCUMENT_NOT_PUBLISHED otherwise.' })
  @ApiCreatedResponse({ type: ConsentDto })
  async grant(@CurrentUser() p: AuthPrincipal, @Body() dto: GrantConsentDto, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const r = await this.consent.grant(p, dto.legalDocumentId, 'optional', ctx);
    if (!r.created) reply.status(200);
    return r.consent;
  }

  @Post('consents/:consentId/withdraw') @HttpCode(200) @RateLimit(20, 60)
  @ApiOperation({ summary: 'Withdraw an optional consent', description: 'Appends a withdrawal record (history is preserved). Idempotent. Terms/privacy/cancellation acceptance cannot be withdrawn.' })
  @ApiOkResponse({ type: ConsentDto })
  withdraw(@CurrentUser() p: AuthPrincipal, @Param('consentId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) { return this.consent.withdraw(p, id, ctx); }

  @Get('legal-acceptances') @RateLimit(120, 60)
  @ApiOperation({ summary: 'My acceptance of terms, privacy and cancellation documents', description: 'superseded=true means a newer version is published and should be accepted. pending lists current documents not yet accepted.' })
  @ApiOkResponse({ type: ConsentListDto })
  acceptances(@CurrentUser() p: AuthPrincipal) { return this.consent.list(p, 'mandatory'); }

  @Post('legal-acceptances') @RateLimit(20, 60)
  @ApiOperation({ summary: 'Accept a published legal document version', description: 'Immutable record of the exact version. 201 first time, 200 on repeat (idempotent).' })
  @ApiCreatedResponse({ type: ConsentDto })
  async accept(@CurrentUser() p: AuthPrincipal, @Body() dto: AcceptLegalDto, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const r = await this.consent.grant(p, dto.legalDocumentId, 'mandatory', ctx);
    if (!r.created) reply.status(200);
    return r.consent;
  }
}

@ApiTags('Legal documents')
@Controller('public/legal-documents')
export class PublicLegalController {
  constructor(private readonly consent: CustomerConsentService) {}

  @Public() @Get() @RateLimit(60, 60)
  @ApiOperation({ summary: 'Currently published legal documents (metadata)', description: 'missingTypes lists document types with no published version: a configuration-required state. No legal text is generated by the API.' })
  @ApiQuery({ name: 'language', required: false, example: 'en' })
  @ApiOkResponse({ type: LegalDocumentListDto })
  list(@Query('language') language?: string) { return this.consent.listPublic(language && /^[a-z]{2}(-[A-Z]{2})?$/.test(language) ? language : undefined); }

  @Public() @Get(':type') @RateLimit(60, 60)
  @ApiOperation({ summary: 'The published document of a type, with its text', description: '404 LEGAL_DOCUMENT_UNAVAILABLE when none is published.' })
  @ApiQuery({ name: 'language', required: false, example: 'en' })
  @ApiOkResponse({ type: LegalDocumentDto })
  get(@Param('type', new ParseEnumPipe(DOC_TYPES)) type: DocType, @Query('language') language?: string) {
    return this.consent.getPublic(type, language && /^[a-z]{2}(-[A-Z]{2})?$/.test(language) ? language : 'en');
  }
}
