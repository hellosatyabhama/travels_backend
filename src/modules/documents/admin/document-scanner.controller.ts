import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import { RequirePermissions } from '../../auth/authorization/decorators';
import { ScannerStatusDto } from '../dto/document.dto';
import { DocumentScanService } from '../scanning/document-scan.service';
import { DOCUMENT_OWNERS } from '../document.constants';

@ApiTags('Admin documents')
@ApiBearerAuth()
@Controller('admin/documents/scanner')
export class DocumentScannerController {
  constructor(private readonly scans: DocumentScanService, private readonly ds: DataSource) {}

  @Get('status') @RateLimit(30, 60) @RequirePermissions('uploads:read')
  @ApiOperation({ summary: 'Malware scanner status', description: 'Requires uploads:read. When the scanner is unavailable or not configured, every document stays quarantined; nothing is ever treated as clean.' })
  @ApiOkResponse({ type: ScannerStatusDto })
  async status() {
    const s = await this.scans.scannerStatus();
    const cats = Object.values(DOCUMENT_OWNERS).map((o) => o.fileCategory);
    const c = (await this.ds.query(
      `SELECT count(*) FILTER (WHERE scan_status = 'pending')::int AS pending, count(*) FILTER (WHERE scan_status = 'failed')::int AS failed FROM stored_files WHERE deleted_at IS NULL AND category = ANY($1)`, [cats]))[0];
    return { ...s, pendingFiles: c.pending, failedFiles: c.failed };
  }
}
