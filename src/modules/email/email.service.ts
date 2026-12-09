import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Environment } from '../../config/environment.js';
import { accountActionEmail } from './templates/account-action.email.js';
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  constructor(private readonly config: ConfigService<Environment, true>) {}
  async sendVerification(
    to: string, registrationId: string, token: string,
    purpose: 'registration' | 'legacy',
  ): Promise<void> {
    if (this.config.getOrThrow('EMAIL_DELIVERY_MODE', { infer: true }) === 'mock') {
      // Disposable integration/browser environments can capture a mock delivery.
      // Never expose the token through HTTP, production config, or application logs.
      const output = process.env.TEST_EMAIL_OUTBOX_FILE;
      const database = this.config.getOrThrow('DATABASE_URL', { infer: true });
      if (process.env.NODE_ENV === 'test' && output &&
          new URL(database).pathname.endsWith('_test')) {
        const file = resolve(output);
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        await appendFile(file, JSON.stringify({ purpose, registrationId, token, to }) + '\n',
          { encoding: 'utf8', mode: 0o600 });
      }
      return;
    }
    const url = new URL('/verify-email', this.config.getOrThrow('FRONTEND_ORIGIN', { infer: true }));
    // Keep secret out of HTTP request lines, proxy logs and Referer headers.
    url.searchParams.set('registrationId', registrationId);
    url.hash = `token=${encodeURIComponent(token)}&purpose=${purpose}`;
    const result = await new Resend(this.config.getOrThrow('RESEND_API_KEY', { infer: true }))
      .emails.send({
        from: this.config.getOrThrow('RESEND_FROM', { infer: true }),
        to, subject: 'Verify your Practice email',
        ...accountActionEmail({
          heading: 'Verify your email',
          description: 'Confirm this email address for your Practice account.',
          button: 'Verify email',
          expiresInMinutes: 15,
          url,
        }),
      }, { signal: AbortSignal.timeout(10000) });
    if (result.error) throw new Error('Verification email provider rejected request');
  }

  async sendReset(to: string, token: string): Promise<void> {
    if (
      this.config.getOrThrow('EMAIL_DELIVERY_MODE', { infer: true }) === 'mock'
    )
      return;
    const url = new URL(
      '/reset-password',
      this.config.getOrThrow('FRONTEND_ORIGIN', { infer: true }),
    );
    url.hash = `token=${encodeURIComponent(token)}`;
    try {
      const result = await new Resend(
        this.config.getOrThrow('RESEND_API_KEY', { infer: true }),
      ).emails.send(
        {
          from: this.config.getOrThrow('RESEND_FROM', { infer: true }),
          to,
          subject: 'Reset your Practice password',
          ...accountActionEmail({
            heading: 'Reset your password',
            description: 'Use the button below to choose a new password for your Practice account.',
            button: 'Reset password',
            expiresInMinutes: this.config.getOrThrow('PASSWORD_RESET_TTL_SECONDS', { infer: true }) / 60,
            url,
          }),
        },
        { signal: AbortSignal.timeout(10000) },
      );
      if (result.error) throw new Error('Email provider rejected request');
    } catch {
      this.logger.error(
        'Password reset email delivery could not be confirmed.',
      );
    }
  }
}
