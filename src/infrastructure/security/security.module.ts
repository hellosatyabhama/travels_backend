import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  APP_FILTER,
  APP_GUARD,
  APP_INTERCEPTOR,
} from '@nestjs/core';
import { RedisModule } from '../redis/redis.module';
import { LoggerModule } from '../logger/logger.module';
import { RateLimitService } from './rate-limit.service';
import {
  RateLimitGuard,
} from '../../common/guards/rate-limit.guard';
import {
  GlobalExceptionFilter,
} from '../../common/filters/global-exception.filter';
import {
  ResponseInterceptor,
} from '../../common/interceptors/response.interceptor';

@Global()
@Module({
  imports: [
    ConfigModule,
    RedisModule,
    LoggerModule,
  ],

  providers: [
    RateLimitService,
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseInterceptor,
    },
  ],

  exports: [RateLimitService],
})
export class SecurityModule {}
