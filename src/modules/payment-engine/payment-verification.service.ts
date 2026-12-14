import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { minor } from '../commercial/common';
import { PAYMENT_PROVIDER, PaymentProvider, ProviderError } from '../payments/provider/provider.types';
import { PaymentSettlementService } from './payment-settlement.service';
import { requireProvider } from './payment-support';

export interface VerifyInput { paymentOrderId: string; providerOrderId: string; providerPaymentId: string; signature: string }

/**
 * The mobile payment-success callback. The device's claim is NEVER proof: it only tells the server WHICH provider payment to look at.
 * The server (1) checks the order belongs to the caller, (2) verifies the checkout signature with the provider secret, (3) fetches the payment
 * from the provider and trusts only that answer (order id, amount, currency, status), then (4) records and settles it exactly as a webhook
 * would. A valid signature on a payment that is merely authorised, failed or still pending never confirms anything. Repeating the call is safe.
 */
@Injectable()
export class PaymentVerificationService {
  constructor(private readonly ds: DataSource, private readonly settlement: PaymentSettlementService, @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null) {}

  async verify(p: AuthPrincipal, dto: VerifyInput, ctx: Partial<ClientContext>) {
    const prov = requireProvider(this.provider);
    const o = (await this.ds.query(`SELECT o.* FROM payment_orders o JOIN bookings b ON b.id = o.booking_id JOIN customer_profiles c ON c.id = b.customer_id WHERE o.id = $1 AND c.user_id = $2`, [dto.paymentOrderId, p.userId]))[0];
    if (!o) throw new NotFoundException({ message: 'PAYMENT_ORDER_NOT_FOUND: payment not found', code: 'PAYMENT_ORDER_NOT_FOUND' });
    if (!o.provider_order_id || o.provider_order_id !== dto.providerOrderId) throw new ConflictException({ message: 'PAYMENT_ORDER_MISMATCH: the payment does not belong to this order', code: 'PAYMENT_ORDER_MISMATCH' });
    if (!prov.verifyCheckoutSignature(dto.providerOrderId, dto.providerPaymentId, dto.signature)) throw new BadRequestException({ message: 'PAYMENT_SIGNATURE_INVALID: the payment could not be verified', code: 'PAYMENT_SIGNATURE_INVALID' });
    let pay;
    try { pay = await prov.fetchPayment(dto.providerPaymentId); } catch (e) {
      if (e instanceof ProviderError && e.kind === 'rejected') throw new ConflictException({ message: 'PAYMENT_NOT_FOUND_AT_PROVIDER: the provider does not know this payment', code: 'PAYMENT_NOT_FOUND_AT_PROVIDER' });
      throw new ServiceUnavailableException({ message: 'PAYMENT_VERIFICATION_UNAVAILABLE: the payment could not be confirmed yet; it will be confirmed automatically, or retry shortly', code: 'PAYMENT_VERIFICATION_UNAVAILABLE' });
    }
    if (pay.orderId !== dto.providerOrderId) throw new ConflictException({ message: 'PAYMENT_ORDER_MISMATCH: the payment does not belong to this order', code: 'PAYMENT_ORDER_MISMATCH' });
    const status = pay.status === 'refunded' ? 'captured' : pay.status;
    const r = await this.settlement.process({ providerPaymentId: pay.id, providerOrderId: dto.providerOrderId, amountMinor: pay.amountMinor, currency: pay.currency, status, method: pay.method, feeMinor: pay.feeMinor, errorCode: pay.errorCode, source: 'callback' }, ctx);
    return this.result(o.id, pay.status, r);
  }

  private async result(orderId: string, providerStatus: string, r: Awaited<ReturnType<PaymentSettlementService['process']>>) {
    const o = (await this.ds.query(`SELECT o.id, o.purpose, o.amount_minor, o.status, b.id AS booking_id, b.booking_status, b.payment_status FROM payment_orders o JOIN bookings b ON b.id = o.booking_id WHERE o.id = $1`, [orderId]))[0];
    let result: 'confirmed' | 'applied' | 'paid' | 'partially_paid' | 'authorized' | 'failed' | 'pending' | 'needs_review' | 'settlement_pending';
    if (r.record.kind === 'failed') result = 'failed';
    else if (r.record.kind === 'authorized') result = 'authorized';
    else if (r.record.kind === 'pending' || r.record.kind === 'unknown_order') result = 'pending';
    else if (!r.settle) result = 'settlement_pending';
    else if (r.settle.outcome === 'exception' || r.settle.outcome === 'needs_review') result = 'needs_review';
    else if (o.purpose === 'change') result = 'applied';
    else if (o.booking_status === 'confirmed' && (o.purpose === 'advance' || o.purpose === 'full')) result = 'confirmed';
    else result = o.payment_status === 'paid' ? 'paid' : 'partially_paid';
    return { paymentOrderId: o.id as string, bookingId: o.booking_id as string, result, providerStatus, orderStatus: o.status as string, bookingStatus: o.booking_status as string, paymentStatus: o.payment_status as string, amountMinor: minor(o.amount_minor) };
  }
}
