import { index, pgTable, text, timestamp, uuid, integer } from 'drizzle-orm/pg-core';

export const pendingRegistrations = pgTable('pending_registrations', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  handle: text('handle'),
  passwordHash: text('password_hash').notNull(),
  challengeDigest: text('challenge_digest').notNull().unique(),
  initiatorDigest: text('initiator_digest').notNull(),
  challengeExpiresAt: timestamp('challenge_expires_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  sendCount: integer('send_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('pending_registrations_email_idx').on(t.email),
  index('pending_registrations_expiry_idx').on(t.expiresAt),
]);
