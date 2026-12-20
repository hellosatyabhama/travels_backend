import { applyDecorators, CallHandler, ExecutionContext, Injectable, NestInterceptor, UseInterceptors } from '@nestjs/common';
import { map, Observable } from 'rxjs';
import { blocked } from './finance-support';
import { MoneyError, serializeMoney } from './money';

/**
 * The single REST API money boundary for the finance controllers: every `*Minor` value in a response becomes a JSON integer, or the request fails with a controlled 422
 * (`AMOUNT_EXCEEDS_API_RANGE`) instead of returning a rounded or truncated number. Runs before the global response envelope.
 */
@Injectable()
export class MoneyResponseInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((data) => {
      try { return serializeMoney(data); }
      catch (e) {
        if (e instanceof MoneyError) throw blocked('AMOUNT_EXCEEDS_API_RANGE', `${e.message}; the figure exists exactly in the ledger but cannot be returned by this API`);
        throw e;
      }
    }));
  }
}
export const FinanceMoney = () => applyDecorators(UseInterceptors(MoneyResponseInterceptor));
