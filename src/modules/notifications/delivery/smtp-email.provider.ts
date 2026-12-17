import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { ChannelProvider, DeliveryRequest, ProviderOutcome, ProviderStatus } from './provider.contract';
import { classifySmtpError } from './retry-policy';

const ADDRESS = /^[^\s@<>"',;:\\]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/;
const LINE_BREAK = new RegExp('[\\r\\n\\u0000-\\u001f\\u2028\\u2029]');

/**
 * General transactional e-mail over the SAME SMTP settings as authentication mail (SMTP_HOST/PORT/USERNAME/PASSWORD/FROM, SMTP_SECURE, SMTP_REQUIRE_TLS=true by
 * default, certificate validation untouched). It is a separate class from the auth mailer on purpose: the auth worker and its secret handling are not shared.
 * No attachments, no custom headers, no recipient other than the one the delivery service resolved from the user's verified address.
 * Only constructed when NOTIFICATION_EMAIL_PROVIDER=smtp. Error text from the server is never copied anywhere: only a classified code.
 */
export class SmtpEmailProvider implements ChannelProvider {
  readonly channel = 'email' as const;
  readonly name = 'smtp';
  private readonly transport: nodemailer.Transporter;
  private readonly from: string;

  constructor(config: ConfigService) {
    this.from = config.getOrThrow<string>('SMTP_FROM');
    const user = config.get<string>('SMTP_USERNAME', '');
    this.transport = nodemailer.createTransport({
      host: config.getOrThrow<string>('SMTP_HOST'),
      port: config.get<number>('SMTP_PORT', 587),
      secure: config.get<boolean>('SMTP_SECURE', false),
      requireTLS: config.get<boolean>('SMTP_REQUIRE_TLS', true),
      auth: user ? { user, pass: config.get<string>('SMTP_PASSWORD', '') } : undefined,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  status(): ProviderStatus { return { provider: this.name, channel: this.channel, configured: true, enabled: true }; }

  async send(req: DeliveryRequest): Promise<ProviderOutcome> {
    if (!ADDRESS.test(req.to) || LINE_BREAK.test(req.to)) return { kind: 'invalid_recipient', code: 'EMAIL_ADDRESS_INVALID' };
    if (!req.title || LINE_BREAK.test(req.title) || req.title.length > 200) return { kind: 'permanent', code: 'EMAIL_SUBJECT_INVALID' };
    try {
      const info = await this.transport.sendMail({ from: this.from, to: req.to, subject: req.title, text: req.body, ...(req.html ? { html: req.html } : {}), messageId: undefined });
      return { kind: 'accepted', providerRef: typeof info.messageId === 'string' ? info.messageId.slice(0, 150) : null };
    } catch (e) {
      return classifySmtpError(e);
    }
  }
}
