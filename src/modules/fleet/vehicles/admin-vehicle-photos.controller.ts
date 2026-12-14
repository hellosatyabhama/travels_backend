import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import { RawResponse } from '../../../common/decorators/raw-response.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions } from '../../auth/authorization/decorators';
import { readSingleFileUpload } from '../../documents/admin/document-upload';
import { ReorderPhotosDto, VehiclePhotoDto, VehiclePhotoListDto } from '../dto/vehicle-photo.dto';
import { VehiclePhotosService } from './vehicle-photos.service';

const NO_FIELDS: ReadonlySet<string> = new Set();

/** Platform staff only (D-01). The photo must belong to the vehicle in the path; a photo id alone grants nothing. */
@ApiTags('Admin vehicle photos')
@ApiBearerAuth()
@Controller('admin/vehicles/:vehicleId/photos')
export class AdminVehiclePhotosController {
  constructor(private readonly photos: VehiclePhotosService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'List vehicle photos', description: 'Requires vehicles:read. Ordered gallery with exactly one primary (when not empty). Metadata only: no storage path, no file id.' })
  @ApiOkResponse({ type: VehiclePhotoListDto })
  list(@Param('vehicleId', ParseUUIDPipe) vehicleId: string) { return this.photos.list(vehicleId); }

  @Post() @HttpCode(201) @RateLimit(20, 300) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Upload a vehicle photo', description: 'Requires vehicles:manage. multipart/form-data with exactly one part "file" (JPEG or PNG, configurable size and pixel limits). The image is fully decoded, orientation applied, ALL metadata (EXIF, GPS, XMP, ICC) removed and re-encoded; only the sanitised bytes are stored privately. The first photo becomes primary. 409 VEHICLE_PHOTO_LIMIT at the gallery limit; 409 VEHICLE_RETIRED / PARTNER_REJECTED when the vehicle is read-only; 503 when the bounded image pipeline is busy. The scan status stays "skipped": re-encoding is not malware scanning.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiCreatedResponse({ type: VehiclePhotoDto })
  async upload(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) vehicleId: string, @Req() req: FastifyRequest, @ClientCtx() ctx: ClientContext) {
    const { file } = await readSingleFileUpload(req, this.photos.maxBytes, NO_FIELDS);
    return this.photos.upload(p, vehicleId, { buffer: file.buffer, mimetype: file.mimetype, filename: file.filename }, ctx);
  }

  @Put('order') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Reorder the gallery', description: 'Requires vehicles:manage. photoIds must list every photo of the vehicle exactly once (422 PHOTO_ORDER_MISMATCH otherwise). The primary flag is not affected.' })
  @ApiOkResponse({ type: VehiclePhotoListDto })
  reorder(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) vehicleId: string, @Body() dto: ReorderPhotosDto, @ClientCtx() ctx: ClientContext) { return this.photos.reorder(p, vehicleId, dto.photoIds, ctx); }

  @Get(':photoId') @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'Vehicle photo metadata', description: 'Requires vehicles:read.' })
  @ApiOkResponse({ type: VehiclePhotoDto })
  get(@Param('vehicleId', ParseUUIDPipe) vehicleId: string, @Param('photoId', ParseUUIDPipe) photoId: string) { return this.photos.get(vehicleId, photoId); }

  @Get(':photoId/file') @RawResponse() @RateLimit(120, 60) @RequirePermissions('vehicles:read')
  @ApiOperation({ summary: 'Download the sanitised image', description: 'Requires vehicles:read. Streams the stored (metadata-free) image; integrity is re-verified against the stored SHA-256; the access is recorded. Private, never cached, nosniff.' })
  @ApiProduces('image/jpeg', 'image/png')
  async content(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) vehicleId: string, @Param('photoId', ParseUUIDPipe) photoId: string, @ClientCtx() ctx: ClientContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const f = await this.photos.content(vehicleId, photoId, p, ctx);
    reply.header('Content-Type', f.mime).header('Content-Length', f.size).header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Content-Disposition', 'inline; filename="vehicle-photo"');
    return new StreamableFile(f.data);
  }

  @Post(':photoId/primary') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Make a photo the primary one', description: 'Requires vehicles:manage. Atomic under the vehicle lock; the previous primary is demoted in the same transaction. Idempotent.' })
  @ApiOkResponse({ type: VehiclePhotoListDto })
  setPrimary(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) vehicleId: string, @Param('photoId', ParseUUIDPipe) photoId: string, @ClientCtx() ctx: ClientContext) { return this.photos.setPrimary(p, vehicleId, photoId, ctx); }

  @Delete(':photoId') @HttpCode(204) @RateLimit(30, 60) @RequirePermissions('vehicles:manage')
  @ApiOperation({ summary: 'Remove a photo', description: 'Requires vehicles:manage. Removes the gallery entry and retires its file (the object is deleted after commit; failures stay reportable as orphans). Removing the primary promotes the first remaining photo.' })
  @ApiNoContentResponse()
  remove(@CurrentUser() p: AuthPrincipal, @Param('vehicleId', ParseUUIDPipe) vehicleId: string, @Param('photoId', ParseUUIDPipe) photoId: string, @ClientCtx() ctx: ClientContext) { return this.photos.remove(p, vehicleId, photoId, ctx); }
}
