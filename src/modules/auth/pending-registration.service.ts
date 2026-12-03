import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, gt } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Environment } from '../../config/environment.js';
import { DatabaseService } from '../../database/database.service.js';
import { pendingRegistrations, users } from '../../database/schema/index.js';
import { generateRandomSystemHandle, systemHandleFromUserId } from '../../common/schemas/user-handle-assign.js';
import type { RegisterInput } from './schemas/auth.schema.js';
import { AuthLimiter } from './auth-security.guard.js';
import { PasswordService } from './password.service.js';
import { EmailService } from '../email/email.service.js';
import { authError } from './auth.errors.js';
import { digest, sameDigest } from './token.service.js';

const token = () => randomBytes(32).toString('base64url');
const VERIFY_MS = 15 * 60_000;
const PENDING_MS = 24 * 60 * 60_000;
const RESEND_MS = 60_000;
export const registrationCookieName = (secure: boolean) => secure
  ? '__Host-pending-registration' : 'practice_pending_registration';

export type PendingStart = { registrationId: string; initiator: string };
export class InvalidVerificationError extends Error {}

@Injectable()
export class PendingRegistrationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly passwords: PasswordService,
    private readonly emails: EmailService,
    private readonly limiter: AuthLimiter,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  private reject(): never {
    throw authError(400, 'VERIFICATION_INVALID', 'Verification link is invalid or expired.');
  }

  async start(input: RegisterInput): Promise<PendingStart> {
    const retry = this.limiter.check(`registration-email:${digest(input.email)}`, 5, 3_600_000);
    if (retry) throw authError(429, 'RATE_LIMITED', 'Too many verification requests.');
    // Do not expose whether an active account with this address exists.
    // A decoy pending identifier deliberately cannot create an account.
    const existing = await this.database.db.select({ id: users.id })
      .from(users).where(eq(users.email, input.email)).limit(1);
    const id = randomUUID(), initiator = token();
    if (existing.length) return { registrationId: id, initiator };
    const challenge = token(), now = Date.now();
    await this.database.db.insert(pendingRegistrations).values({
      id, email: input.email, name: input.name, handle: input.handle ?? null,
      passwordHash: await this.passwords.hash(input.password),
      challengeDigest: digest(challenge), initiatorDigest: digest(initiator),
      challengeExpiresAt: new Date(now + VERIFY_MS),
      expiresAt: new Date(now + PENDING_MS),
      sentAt: new Date(now), sendCount: 1,
    });
    try {
      await this.emails.sendVerification(input.email, id, challenge, 'registration');
    } catch {
      await this.database.db.delete(pendingRegistrations).where(eq(pendingRegistrations.id, id));
      throw new ServiceUnavailableException('Verification email could not be sent. Try again later.');
    }
    return { registrationId: id, initiator };
  }

  async resend(registrationId: string, initiator: string): Promise<void> {
    const next = await this.database.db.transaction(async (tx) => {
      const [p] = await tx.select().from(pendingRegistrations)
        .where(eq(pendingRegistrations.id, registrationId)).for('update');
      if (!p || !sameDigest(p.initiatorDigest, digest(initiator)) ||
          p.expiresAt.getTime() <= Date.now()) this.reject();
      if (p.sentAt && Date.now() - p.sentAt.getTime() < RESEND_MS)
        throw authError(429, 'RATE_LIMITED', 'Please wait before requesting another email.');
      if (p.sendCount >= 5) throw authError(429, 'RATE_LIMITED', 'Verification limit reached.');
      const challenge = token(), now = new Date();
      await tx.update(pendingRegistrations).set({
        challengeDigest: digest(challenge),
        challengeExpiresAt: new Date(Math.min(p.expiresAt.getTime(), now.getTime() + VERIFY_MS)),
        sentAt: now, sendCount: p.sendCount + 1,
      }).where(eq(pendingRegistrations.id, registrationId));
      return { email: p.email, challenge };
    });
    try {
      await this.emails.sendVerification(next.email, registrationId, next.challenge, 'registration');
    } catch {
      throw new ServiceUnavailableException('Verification email could not be sent. Try again later.');
    }
  }

  async activate(registrationId: string, verificationToken: string, initiator: string): Promise<void> {
    if (!/^[a-f0-9-]{36}$/i.test(registrationId) ||
        !/^[A-Za-z0-9_-]{43}$/.test(verificationToken)) this.reject();
    try {
      await this.database.db.transaction(async (tx) => {
        const [p] = await tx.select().from(pendingRegistrations)
          .where(eq(pendingRegistrations.id, registrationId)).for('update');
        if (!p || p.expiresAt.getTime() <= Date.now() ||
            p.challengeExpiresAt.getTime() <= Date.now() ||
            !sameDigest(p.challengeDigest, digest(verificationToken)) ||
            !sameDigest(p.initiatorDigest, digest(initiator))) this.reject();
        const now = new Date(), id = randomUUID();
        // Conflicting email or handle must not silently switch the recipient account.
        const handle = p.handle ?? systemHandleFromUserId(id);
        await tx.insert(users).values({
          id, name: p.name, email: p.email, passwordHash: p.passwordHash,
          handle, emailVerifiedAt: now,
        });
        await tx.delete(pendingRegistrations).where(eq(pendingRegistrations.id, p.id));
        // Other registrations with the same email are stale after first activation.
        await tx.delete(pendingRegistrations).where(eq(pendingRegistrations.email, p.email));
      });
    } catch (error) {
      if (error instanceof InvalidVerificationError) this.reject();
      const cause = (error as { cause?: { code?: string }; code?: string }).cause ??
        (error as { code?: string });
      if (cause?.code === '23505') this.reject();
      throw error;
    }
  }
}
