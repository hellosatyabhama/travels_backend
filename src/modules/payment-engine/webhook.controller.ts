import { Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { Public, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { paged } from './payment-support';
import { WebhookEventPage, WebhookQuery, WebhookReplayDto } from './payment.dto';
import { WebhookService } from './webhook.service';

/**
 * Provider webhook receiver. PUBLIC (the provider holds no JWT) but authenticated by the provider's HMAC signature over the RAW body, which is
 * checked before anything is read or stored. It is deliberately left out of the customer API documentation.
 */
@ApiTags('Payment provider webhooks')
@Controller()
export class WebhookController {
  constructor(private readonly svc: WebhookService) {}

  @Post('webhooks/razorpay') @Public() @HttpCode(200) @RateLimit(600, 60) @ApiExcludeEndpoint()
  receive(@Req() req: { rawBody?: Buffer }, @Headers('x-razorpay-signature') signature: string | undefined, @Headers('x-razorpay-event-id') eventId: string | undefined) {
    return this.svc.ingest(req.rawBody, signature, eventId);
  }
}

@ApiTags('Admin: payment webhook events')
@ApiBearerAuth()
@Controller('admin/webhook-events')
export class AdminWebhookController {
  constructor(private readonly svc: WebhookService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('webhooks:read') @ApiOperation({ summary: 'Stored provider webhook events', description: 'Only normalised, minimal events are stored (ids, amounts, statuses): never the raw body or card details.' }) @ApiOkResponse({ type: WebhookEventPage })
  async list(@Query() q: WebhookQuery) { return paged(await this.svc.list({ status: q.status, limit: q.limit, offset: q.skip }), q); }

  @Post(':id/replay') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('webhooks:replay') @RequireRecentAuth()
  @ApiOperation({ summary: 'Process a failed or parked event again', description: 'Only failed or parked events; a processed event is never re-applied.' }) @ApiOkResponse({ type: WebhookReplayDto })
  replay(@Param('id', ParseUUIDPipe) id: string) { return this.svc.replay(id); }
}
