import { ConfigService } from '@nestjs/config';
import { PAYMENT_PROVIDER, PaymentProvider } from '../payments/provider/provider.types';
import { RazorpayProvider } from '../payments/provider/razorpay.provider';
import { TestPaymentProvider } from '../payments/provider/test.provider';

/** The provider is chosen by configuration only. 'none' (default) yields null and every payment endpoint answers 503; 'test' is refused in production by env validation. */
export const paymentProviderFactory = {
  provide: PAYMENT_PROVIDER,
  inject: [ConfigService],
  useFactory: (c: ConfigService): PaymentProvider | null => {
    const kind = c.get<string>('PAYMENT_PROVIDER', 'none');
    if (kind === 'test') return new TestPaymentProvider();
    if (kind === 'razorpay') {
      return new RazorpayProvider(String(c.get('RAZORPAY_KEY_ID')), String(c.get('RAZORPAY_KEY_SECRET')), String(c.get('RAZORPAY_WEBHOOK_SECRET')),
        c.get('PAYMENT_PROVIDER_MODE') === 'live' ? 'live' : 'test', Number(c.get('PAYMENT_PROVIDER_TIMEOUT_MS')) || 8000);
    }
    return null;
  },
};
