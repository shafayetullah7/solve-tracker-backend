import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseService } from '../../database/database.service.js';
import { emailVerificationChallenges, users } from '../../database/schema/index.js';
import type { Environment } from '../../config/environment.js';
import { AuthRepository } from './auth.repository.js';
import { AuthLimiter } from './auth-security.guard.js';
import { EmailService } from '../email/email.service.js';
import { authError } from './auth.errors.js';
import { digest, sameDigest } from './token.service.js';

const secret = () => randomBytes(32).toString('base64url');
export const legacyCookieName = (secure: boolean) =>
  secure ? '__Host-existing-email-proof' : 'practice_existing_email_proof';

@Injectable()
export class ExistingEmailVerificationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: AuthRepository,
    private readonly emails: EmailService,
    private readonly limiter: AuthLimiter,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  private invalid(): never {
    throw authError(400, 'VERIFICATION_INVALID', 'Verification link is invalid or expired.');
  }

  async request(userId: string, sessionId: string) {
    const user = await this.repo.findUserById(userId);
    if (!user) this.invalid();
    if (user.emailVerifiedAt) return null;
    const retry = this.limiter.check(`existing-email:${digest(user.email)}`, 5, 3_600_000);
    if (retry) throw authError(429, 'RATE_LIMITED', 'Too many verification requests.');
    const id = randomUUID(), token = secret(), initiator = secret();
    await this.database.db.insert(emailVerificationChallenges).values({
      id, userId, sessionId, challengeDigest: digest(token),
      initiatorDigest: digest(initiator),
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });
    try {
      await this.emails.sendVerification(user.email, id, token, 'legacy');
    } catch {
      await this.database.db.delete(emailVerificationChallenges)
        .where(eq(emailVerificationChallenges.id, id));
      throw new ServiceUnavailableException('Verification email could not be sent.');
    }
    return { id, initiator };
  }

  async complete(userId: string, sessionId: string, challengeId: string,
    token: string, initiator: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) this.invalid();
    await this.database.db.transaction(async tx => {
      const [challenge] = await tx.select().from(emailVerificationChallenges)
        .where(eq(emailVerificationChallenges.id, challengeId)).for('update');
      if (!challenge || challenge.userId !== userId || challenge.sessionId !== sessionId ||
          challenge.consumedAt || challenge.expiresAt.getTime() <= Date.now() ||
          !sameDigest(challenge.challengeDigest, digest(token)) ||
          !sameDigest(challenge.initiatorDigest, digest(initiator))) this.invalid();
      const now = new Date();
      await tx.update(users).set({ emailVerifiedAt: now, updatedAt: now })
        .where(eq(users.id, userId));
      await tx.update(emailVerificationChallenges).set({ consumedAt: now })
        .where(eq(emailVerificationChallenges.id, challengeId));
    });
  }
}
