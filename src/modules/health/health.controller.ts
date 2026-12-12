import { Public } from '../auth/authorization/decorators';
import { SkipRateLimit } from '../../common/decorators/skip-rate-limit.decorator';
import { RawResponse } from '../../common/decorators/raw-response.decorator';
import {
  Controller,
  Get,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { HealthService } from './health.service';

@ApiTags('Health')
@Public()
@RawResponse()
@SkipRateLimit()
@Controller('health')
export class HealthController {
  constructor(
    private readonly healthService: HealthService,
  ) {}

  @Get()
  health() {
    return this.ready();
  }

  @Get('live')
  live() {
    return this.healthService.liveness();
  }

  @Get('ready')
  async ready() {
    const result = await this.healthService.readiness();

    if (result.status !== 'ok') {
      throw new ServiceUnavailableException(result);
    }

    return result;
  }
}

