import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const registrationVerificationReceipts = pgTable(
  'registration_verification_receipts',
  {
    registrationId: uuid('registration_id').primaryKey(),
    challengeDigest: text('challenge_digest').notNull(),
    initiatorDigest: text('initiator_digest').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('registration_verification_receipts_expiry_idx').on(t.expiresAt)],
);
