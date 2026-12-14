import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import { RawResponse } from '../../../common/decorators/raw-response.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { DocumentConfig } from '../../documents/document.config';
import { readSingleFileUpload } from '../../documents/admin/document-upload';
import { DocumentDto, DocumentListDto, RejectDocumentDto } from '../../documents/dto/document.dto';
import { DocumentEngineService } from '../../documents/engine/document-engine.service';

const TYPE_CODE = /^[A-Z0-9_]{2,60}$/;
const ALLOWED_FIELDS = new Set(['documentTypeCode', 'issuedOn', 'expiresOn']);

/**
 * Driver documents, managed by platform staff (the driver's own uploads go through /driver/documents). Built on the shared DocumentEngineService: the same
 * quarantine, scan binding, review trail, supersede and audited-download rules as every other document owner. Possession of a
 * document or file id grants nothing: every route needs a staff permission and the document must belong to the driver in the path.
 * No document NUMBER is collected here (the approved encryption strategy for numbers is scheduled for batch 11.12).
 */
@ApiTags('Admin driver documents')
@ApiBearerAuth()
@Controller('admin/drivers/:driverId/documents')
export class AdminDriverDocumentsController {
  constructor(private readonly docs: DocumentEngineService, private readonly cfg: DocumentConfig) {}

  @Post() @HttpCode(201) @RateLimit(20, 300) @RequirePermissions('drivers:manage')
  @ApiOperation({ summary: 'Upload a driver document on behalf of the driver (quarantined until scanned)', description: 'Requires drivers:manage. multipart/form-data with one part "file" (PDF, JPEG or PNG) and the fields documentTypeCode (required), issuedOn and expiresOn (YYYY-MM-DD). The file is stored privately, byte for byte, and stays quarantined until the malware scanner reports it clean. document_number is not accepted yet (it needs the sensitive-data encryption batch).' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file', 'documentTypeCode'], properties: { file: { type: 'string', format: 'binary' }, documentTypeCode: { type: 'string', example: 'DRIVER_LICENCE' }, issuedOn: { type: 'string', example: '2026-01-31' }, expiresOn: { type: 'string', example: '2028-01-30' } } } })
  @ApiCreatedResponse({ type: DocumentDto })
  async upload(@CurrentUser() p: AuthPrincipal, @Param('driverId', ParseUUIDPipe) driverId: string, @Req() req: FastifyRequest, @ClientCtx() ctx: ClientContext) {
    const { file, fields } = await readSingleFileUpload(req, this.cfg.maxBytes, ALLOWED_FIELDS);
    if (!fields.documentTypeCode || !TYPE_CODE.test(fields.documentTypeCode)) throw new BadRequestException({ message: 'documentTypeCode is required (e.g. DRIVER_LICENCE)', code: 'INVALID_DOCUMENT_TYPE' });
    return this.docs.submit('driver', driverId, { file, documentTypeCode: fields.documentTypeCode, issuedOn: fields.issuedOn, expiresOn: fields.expiresOn }, p, ctx);
  }

  @Get() @RateLimit(120, 60) @RequirePermissions('documents:review')
  @ApiOperation({ summary: 'List a driver\'s documents', description: 'Requires documents:review. Metadata only: no storage path, no file content.' })
  @ApiOkResponse({ type: DocumentListDto })
  async list(@Param('driverId', ParseUUIDPipe) driverId: string) { return { items: await this.docs.list('driver', driverId) }; }

  @Get(':documentId') @RateLimit(120, 60) @RequirePermissions('documents:review')
  @ApiOperation({ summary: 'Document detail', description: 'Requires documents:review.' })
  @ApiOkResponse({ type: DocumentDto })
  get(@Param('driverId', ParseUUIDPipe) driverId: string, @Param('documentId', ParseUUIDPipe) id: string) { return this.docs.get('driver', driverId, id); }

  @Get(':documentId/file') @RawResponse() @RateLimit(60, 60) @RequirePermissions('documents:review')
  @ApiOperation({ summary: 'Download a clean document (audited)', description: 'Requires documents:review. Quarantined (not clean) documents answer 409 DOCUMENT_QUARANTINED. Always an attachment, nosniff, never cached; integrity is re-verified against the SHA-256 on every read; every download is recorded.' })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  async download(@CurrentUser() p: AuthPrincipal, @Param('driverId', ParseUUIDPipe) driverId: string, @Param('documentId', ParseUUIDPipe) id: string,
    @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const f = await this.docs.download('driver', driverId, id, p, ctx);
    reply.header('Content-Type', f.mime).header('Content-Length', f.size).header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Content-Disposition', `attachment; filename="${f.fileName.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    return new StreamableFile(f.data);
  }

  @Post(':documentId/start-review') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('documents:review') @RequireRecentAuth()
  @ApiOperation({ summary: 'Start administrative review', description: 'Requires documents:review and recent step-up. uploaded -> under_review; only possible once the scan is clean (409 DOCUMENT_NOT_SCANNED / DOCUMENT_INFECTED otherwise).' })
  @ApiOkResponse({ type: DocumentDto })
  start(@CurrentUser() p: AuthPrincipal, @Param('driverId', ParseUUIDPipe) driverId: string, @Param('documentId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) {
    return this.docs.startReview('driver', driverId, id, p, ctx);
  }

  @Post(':documentId/approve') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('documents:review') @RequireRecentAuth()
  @ApiOperation({ summary: 'Approve a document', description: 'Requires documents:review and recent step-up. under_review -> approved; needs a clean scan, a valid future expiry where the type requires one; supersedes the previously approved document of the same type.' })
  @ApiOkResponse({ type: DocumentDto })
  approve(@CurrentUser() p: AuthPrincipal, @Param('driverId', ParseUUIDPipe) driverId: string, @Param('documentId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) {
    return this.docs.approve('driver', driverId, id, p, ctx);
  }

  @Post(':documentId/reject') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('documents:review') @RequireRecentAuth()
  @ApiOperation({ summary: 'Reject a document', description: 'Requires documents:review, recent step-up and a reason. Allowed from uploaded or under_review in any scan state (an infected or unscannable upload can always be rejected).' })
  @ApiOkResponse({ type: DocumentDto })
  reject(@CurrentUser() p: AuthPrincipal, @Param('driverId', ParseUUIDPipe) driverId: string, @Param('documentId', ParseUUIDPipe) id: string, @Body() dto: RejectDocumentDto, @ClientCtx() ctx: ClientContext) {
    return this.docs.reject('driver', driverId, id, dto.reason, p, ctx);
  }

  @Post(':documentId/rescan') @HttpCode(200) @RateLimit(10, 300) @RequirePermissions('drivers:manage')
  @ApiOperation({ summary: 'Requeue a failed scan', description: 'Requires drivers:manage. Only a failed scan can be requeued (fresh attempt budget). Clean and infected verdicts are final.' })
  @ApiOkResponse({ type: DocumentDto })
  rescan(@CurrentUser() p: AuthPrincipal, @Param('driverId', ParseUUIDPipe) driverId: string, @Param('documentId', ParseUUIDPipe) id: string, @ClientCtx() ctx: ClientContext) {
    return this.docs.requeueScan('driver', driverId, id, p, ctx);
  }
}
