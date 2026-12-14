import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import { RequirePermissions } from '../../auth/authorization/decorators';
import { AdminDocumentQueueService } from './admin-document-queue.service';
import { DocumentQueueDto, DocumentQueueQueryDto } from './admin-document-queue.dto';

@ApiTags('Admin document queue')
@ApiBearerAuth()
@Controller('admin/documents')
export class AdminDocumentQueueController {
  constructor(private readonly svc: AdminDocumentQueueService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('documents:review')
  @ApiOperation({
    summary: 'Document work queues across partners, vehicles and drivers',
    description: 'Requires documents:review. `queue` selects review (clean scan, waiting for staff), awaiting_scan, expiring (within withinDays, default 30) or expired. Metadata only: no document numbers, hashes or storage details. Review decisions use the per-owner routes (/admin/{partners|vehicles|drivers}/{id}/documents/{documentId}/...). Expiry is computed from the stored date, never from a job.',
  })
  @ApiOkResponse({ type: DocumentQueueDto })
  list(@Query() q: DocumentQueueQueryDto) { return this.svc.list(q); }
}
