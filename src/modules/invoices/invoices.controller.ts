// @db-gen:manual
import { FinanceMoney } from '../finance/money-response.interceptor';
import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { BillingService } from '../billing/billing.service';
import { FinanceDoc, paged, rid, FinanceObject } from '../finance/finance-http';
import { FinanceActors } from '../finance/finance-support';
import { CancelDraftDto, CreateCreditNoteDto, CreateSequenceDto, CreditNotePage, CreditNoteQuery, DraftResultDto, InvoicePage, InvoiceQuery, IssuedResultDto, SeriesDto } from './dto/invoices.dto';
import { InvoicePdfService } from './invoice-pdf.service';
import { InvoicesService } from './invoices.service';

const pdf = (r: { data: Buffer; filename: string }) => new StreamableFile(r.data, { type: 'application/pdf', disposition: `attachment; filename="${r.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"` });

/** A customer's own invoices and credit notes. The customer is ALWAYS the authenticated account; another customer's document answers 404 like a missing one. */
@ApiTags('Billing - customer')
@ApiBearerAuth()
@FinanceMoney()
@Controller()
export class CustomerBillingController {
  constructor(private readonly invoices: InvoicesService, private readonly billing: BillingService, private readonly pdfs: InvoicePdfService, private readonly actors: FinanceActors) {}

  @Get('billing/bookings/:bookingId/summary') @RateLimit(60, 60) @RequirePermissions('bookings:read_own') @FinanceDoc('bookings:read_own', { scope: 'own bookings' })
  @ApiOperation({ summary: 'Financial summary of my booking', description: 'Quoted, confirmed and final amounts, collected, refunded and pending refunds, outstanding amount and invoices. Read from authoritative records; nothing is re-priced. Amounts are integer minor units.' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async summary(@CurrentUser() p: AuthPrincipal, @Param('bookingId', ParseUUIDPipe) bookingId: string) { return this.billing.summaryFor(bookingId, { customerId: await this.actors.customerId(p.userId) }); }

  @Get('invoices') @RateLimit(60, 60) @RequirePermissions('invoices:read_own') @FinanceDoc('invoices:read_own', { scope: 'own invoices' })
  @ApiOperation({ summary: 'My issued invoices' }) @ApiOkResponse({ type: InvoicePage })
  async list(@CurrentUser() p: AuthPrincipal, @Query() q: InvoiceQuery) { return paged(await this.invoices.list({ customerId: await this.actors.customerId(p.userId) }, q), q); }

  @Get('invoices/:id') @RateLimit(60, 60) @RequirePermissions('invoices:read_own') @FinanceDoc('invoices:read_own', { scope: 'own invoices' })
  @ApiOperation({ summary: 'One of my invoices (issued snapshot, lines, tax components, credit notes)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async detail(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.invoices.detail(id, { customerId: await this.actors.customerId(p.userId) }); }

  @Get('invoices/:id/pdf') @RateLimit(20, 60) @RequirePermissions('invoices:read_own') @FinanceDoc('invoices:read_own', { scope: 'own invoices' }) @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Download my invoice PDF', description: 'Generated from the immutable issued snapshot. Streamed through this authorised endpoint only: there is no public or permanent URL.' }) @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'The PDF document, streamed (application/pdf).', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } })
  async pdf(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { await this.invoices.detail(id, { customerId: await this.actors.customerId(p.userId) }); return pdf(await this.pdfs.read('invoice', id)); }

  @Get('credit-notes') @RateLimit(60, 60) @RequirePermissions('invoices:read_own') @FinanceDoc('invoices:read_own', { scope: 'own credit notes' })
  @ApiOperation({ summary: 'My issued credit notes' }) @ApiOkResponse({ type: CreditNotePage })
  async creditNotes(@CurrentUser() p: AuthPrincipal, @Query() q: CreditNoteQuery) { return paged(await this.invoices.listCreditNotes({ customerId: await this.actors.customerId(p.userId) }, q), q); }

  @Get('credit-notes/:id') @RateLimit(60, 60) @RequirePermissions('invoices:read_own') @FinanceDoc('invoices:read_own', { scope: 'own credit notes' })
  @ApiOperation({ summary: 'One of my credit notes' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async creditNote(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.invoices.creditNoteDetail(id, { customerId: await this.actors.customerId(p.userId) }); }

  @Get('credit-notes/:id/pdf') @RateLimit(20, 60) @RequirePermissions('invoices:read_own') @FinanceDoc('invoices:read_own', { scope: 'own credit notes' }) @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Download my credit note PDF' }) @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'The PDF document, streamed (application/pdf).', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } })
  async creditNotePdf(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { await this.invoices.creditNoteDetail(id, { customerId: await this.actors.customerId(p.userId) }); return pdf(await this.pdfs.read('credit_note', id)); }
}

/** Staff invoice and credit-note operations. Issuing needs the permission AND a recent authentication; every action is audited. */
@ApiTags('Billing - staff')
@ApiBearerAuth()
@FinanceMoney()
@Controller('admin/finance')
export class AdminInvoicesController {
  constructor(private readonly invoices: InvoicesService, private readonly billing: BillingService, private readonly pdfs: InvoicePdfService) {}

  @Get('bookings/:bookingId/summary') @RateLimit(60, 60) @RequirePermissions('invoices:read') @FinanceDoc('invoices:read')
  @ApiOperation({ summary: 'Financial summary of a booking (staff)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async summary(@Param('bookingId', ParseUUIDPipe) bookingId: string) { return this.billing.summaryFor(bookingId, {}); }

  @Get('invoices') @RateLimit(60, 60) @RequirePermissions('invoices:read') @FinanceDoc('invoices:read')
  @ApiOperation({ summary: 'Invoices (all customers)' }) @ApiOkResponse({ type: InvoicePage })
  async list(@Query() q: InvoiceQuery) { return paged(await this.invoices.list({}, q), q); }

  @Get('invoices/:id') @RateLimit(60, 60) @RequirePermissions('invoices:read') @FinanceDoc('invoices:read')
  @ApiOperation({ summary: 'Invoice detail' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async detail(@Param('id', ParseUUIDPipe) id: string) { return this.invoices.detail(id, {}); }

  @Get('invoices/:id/pdf') @RateLimit(20, 60) @RequirePermissions('invoices:read') @FinanceDoc('invoices:read') @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Invoice PDF (generated once from the issued snapshot, then served unchanged)' }) @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'The PDF document, streamed (application/pdf).', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } })
  async pdf(@Param('id', ParseUUIDPipe) id: string) { return pdf(await this.pdfs.read('invoice', id)); }

  @Post('bookings/:bookingId/invoice-draft') @RateLimit(20, 60) @RequirePermissions('invoices:issue') @FinanceDoc('invoices:issue', { flag: 'FINANCE_INVOICING_ENABLED' })
  @ApiOperation({ summary: 'Draft the invoice of a completed booking', description: 'Built from the frozen quote lines. Blocked (422, with a financial exception) when the completed-trip bill disagrees with the booking, and when no tax policy is effective.' }) @ApiCreatedResponse({ type: DraftResultDto })
  async draft(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('bookingId', ParseUUIDPipe) bookingId: string) { return this.invoices.createDraft(p.userId, bookingId, rid(req)); }

  @Post('invoices/:id/issue') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('invoices:issue') @RequireRecentAuth() @FinanceDoc('invoices:issue', { stepUp: true, flag: 'FINANCE_INVOICING_ENABLED' })
  @ApiOperation({ summary: 'Issue an invoice', description: 'Allocates the number inside the transaction (no number is lost on failure) and freezes the document. 422 INVOICE_SEQUENCE_UNCONFIGURED when the series is not set up.' }) @ApiOkResponse({ type: IssuedResultDto })
  async issue(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: SeriesDto) { return this.invoices.issue(p.userId, id, b.seriesCode, rid(req)); }

  @Post('invoices/:id/cancel') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('invoices:issue') @FinanceDoc('invoices:issue')
  @ApiOperation({ summary: 'Cancel a DRAFT invoice (an issued invoice is corrected with a credit note)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async cancel(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: CancelDraftDto) { return this.invoices.cancelDraft(p.userId, id, b.reason, rid(req)); }

  @Get('invoice-sequences') @RateLimit(30, 60) @RequirePermissions('finance:manage_policies') @FinanceDoc('finance:manage_policies')
  @ApiOperation({ summary: 'Invoice number series (counters)' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async sequences() { return this.invoices.listSequences(); }

  @Post('invoice-sequences') @RateLimit(10, 60) @RequirePermissions('finance:manage_policies') @RequireRecentAuth() @FinanceDoc('finance:manage_policies', { stepUp: true })
  @ApiOperation({ summary: 'Configure a number series for a financial year', description: 'The series code and prefix are approved by the business (D-FIN-09); nothing is seeded. A counter is never edited or reset.' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async createSequence(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Body() b: CreateSequenceDto) { return this.invoices.createSequence(p.userId, b, rid(req)); }

  @Post('invoices/:id/credit-notes') @RateLimit(20, 60) @RequirePermissions('invoices:credit_note') @FinanceDoc('invoices:credit_note')
  @ApiOperation({ summary: 'Draft a credit note against an issued invoice', description: 'Idempotent on idempotencyKey. Per-line, tax and invoice-total limits are enforced here and again by the database at issue.' })
  @ApiCreatedResponse({ type: FinanceObject, description: 'Created.' })
  async createCreditNote(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: CreateCreditNoteDto) { return this.invoices.createCreditNote(p.userId, id, b, rid(req)); }

  @Get('credit-notes') @RateLimit(60, 60) @RequirePermissions('invoices:read') @FinanceDoc('invoices:read')
  @ApiOperation({ summary: 'Credit notes' }) @ApiOkResponse({ type: CreditNotePage })
  async creditNotes(@Query() q: CreditNoteQuery) { return paged(await this.invoices.listCreditNotes({}, q), q); }

  @Get('credit-notes/:id') @RateLimit(60, 60) @RequirePermissions('invoices:read') @FinanceDoc('invoices:read')
  @ApiOperation({ summary: 'Credit note detail' })
  @ApiOkResponse({ type: FinanceObject, description: 'Success.' })
  async creditNote(@Param('id', ParseUUIDPipe) id: string) { return this.invoices.creditNoteDetail(id, {}); }

  @Get('credit-notes/:id/pdf') @RateLimit(20, 60) @RequirePermissions('invoices:read') @FinanceDoc('invoices:read') @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Credit note PDF' }) @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'The PDF document, streamed (application/pdf).', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } })
  async creditNotePdf(@Param('id', ParseUUIDPipe) id: string) { return pdf(await this.pdfs.read('credit_note', id)); }

  @Post('credit-notes/:id/issue') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('invoices:credit_note') @RequireRecentAuth() @FinanceDoc('invoices:credit_note', { stepUp: true, flag: 'FINANCE_INVOICING_ENABLED' })
  @ApiOperation({ summary: 'Issue a credit note', description: 'Numbers and freezes it. The database refuses a note that would take issued credits above the invoice total.' }) @ApiOkResponse({ type: IssuedResultDto })
  async issueCreditNote(@CurrentUser() p: AuthPrincipal, @Req() req: { id?: string }, @Param('id', ParseUUIDPipe) id: string, @Body() b: SeriesDto) { return this.invoices.issueCreditNote(p.userId, id, b.seriesCode, rid(req)); }
}
