import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseService } from '../../../database/database.service.js';
import {
  pendingRegistrations,
  registrationVerificationReceipts,
  users,
} from '../../../database/schema/index.js';
import { systemHandleFromUserId } from '../../../common/schemas/user-handle-assign.js';
import type { RegisterInput } from '../schemas/auth.schema.js';
import { AuthLimiter } from '../http/auth-security.guard.js';
import { PasswordService } from './password.service.js';
import { EmailService } from '../../email/email.service.js';
import { authError } from '../auth.errors.js';
import { digest, sameDigest } from '../session/token.service.js';

const token = () => randomBytes(32).toString('base64url');
const VERIFY_MS = 15 * 60_000;
const PENDING_MS = 24 * 60 * 60_000;
const RESEND_MS = 60_000;
export const registrationCookieName = (secure: boolean) => secure
  ? '__Host-pending-registration' : 'practice_pending_registration';

export type PendingStart = { registrationId: string; initiator: string };

@Injectable()
export class PendingRegistrationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly passwords: PasswordService,
    private readonly emails: EmailService,
    private readonly limiter: AuthLimiter,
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
    await this.database.db.transaction(async (tx) => {
      const [p] = await tx.select().from(pendingRegistrations)
        .where(eq(pendingRegistrations.id, registrationId)).for('update');
      if (!p || !sameDigest(p.initiatorDigest, digest(initiator)) ||
          p.expiresAt.getTime() <= Date.now()) this.reject();
      if (p.sentAt && Date.now() - p.sentAt.getTime() < RESEND_MS)
        throw authError(429, 'RATE_LIMITED', 'Please wait before requesting another email.');
      if (p.sendCount >= 5) throw authError(429, 'RATE_LIMITED', 'Verification limit reached.');
      const challenge = token(), now = new Date();
      // Retain the previous valid proof when the mail provider rejects a resend.
      // Hold the row lock while delivering; a failed send rolls back the rotation.
      // This bounds concurrency and prevents a failed resend from stranding the user.
      try {
        await this.emails.sendVerification(p.email, registrationId, challenge, 'registration');
      } catch {
        throw new ServiceUnavailableException('Verification email could not be sent. Try again later.');
      }
      await tx.update(pendingRegistrations).set({
        challengeDigest: digest(challenge),
        challengeExpiresAt: new Date(Math.min(p.expiresAt.getTime(), now.getTime() + VERIFY_MS)),
        sentAt: now, sendCount: p.sendCount + 1,
      }).where(eq(pendingRegistrations.id, registrationId));
    });
  }

  async activate(registrationId: string, verificationToken: string, initiator: string): Promise<void> {
    if (!/^[a-f0-9-]{36}$/i.test(registrationId) ||
        !/^[A-Za-z0-9_-]{43}$/.test(verificationToken) ||
        !/^[A-Za-z0-9_-]{43}$/.test(initiator)) this.reject();
    const challengeDigest = digest(verificationToken);
    const initiatorDigest = digest(initiator);
    try {
      await this.database.db.transaction(async (tx) => {
        const [registration] = await tx.select({ email: pendingRegistrations.email })
          .from(pendingRegistrations).where(eq(pendingRegistrations.id, registrationId));
        if (registration) {
          // Serialize different pending registrations for the same address before
          // locking a row. The winner removes all pending rows for that address.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${registration.email}, 0))`);
        }
        const [p] = await tx.select().from(pendingRegistrations)
          .where(eq(pendingRegistrations.id, registrationId)).for('update');
        const now = new Date();
        if (!p) {
          // A concurrent activation may have committed while the pending row was locked.
          const [receipt] = await tx.select().from(registrationVerificationReceipts)
            .where(eq(registrationVerificationReceipts.registrationId, registrationId));
          if (!receipt || receipt.expiresAt <= now ||
              !sameDigest(receipt.challengeDigest, challengeDigest) ||
              !sameDigest(receipt.initiatorDigest, initiatorDigest)) this.reject();
          return;
        }
        if (p.expiresAt <= now || p.challengeExpiresAt <= now ||
            !sameDigest(p.challengeDigest, challengeDigest) ||
            !sameDigest(p.initiatorDigest, initiatorDigest)) this.reject();
        const id = randomUUID();
        // Conflicting email or handle must not silently switch the recipient account.
        const handle = p.handle ?? systemHandleFromUserId(id);
        await tx.insert(users).values({
          id, name: p.name, email: p.email, passwordHash: p.passwordHash,
          handle, emailVerifiedAt: now,
        });
        await tx.insert(registrationVerificationReceipts).values({
          registrationId, challengeDigest, initiatorDigest,
          expiresAt: new Date(now.getTime() + VERIFY_MS),
        });
        // Other registrations with the same email are stale after first activation.
        await tx.delete(pendingRegistrations).where(eq(pendingRegistrations.email, p.email));
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string }; code?: string }).cause ??
        (error as { code?: string });
      if (cause?.code === '23505') this.reject();
      throw error;
    }
  }
}
