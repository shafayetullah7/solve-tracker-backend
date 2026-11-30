import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/** Independent of users and guides so cascading hard deletes cannot erase
 * pending filesystem cleanup requests. Never expose storageKey to clients.
 */
export const learningImageCleanupOutbox = pgTable('learning_image_cleanup_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  storageKey: text('storage_key').notNull().unique(),
  queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
  attempts: integer('attempts').notNull().default(0),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
}, (t) => [
  index('learning_image_cleanup_outbox_queued_idx').on(t.queuedAt),
  check('learning_image_cleanup_outbox_attempts_check', sql`${t.attempts} >= 0`),
  check('learning_image_cleanup_outbox_key_check', sql`${t.storageKey} ~ '^[a-f0-9]{32}),
]);
`),
]);
