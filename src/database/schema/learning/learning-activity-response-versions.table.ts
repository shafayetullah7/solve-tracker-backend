import { sql } from 'drizzle-orm';
import { bigint, check, foreignKey, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { learningActivityResponses } from './learning-activity-responses.table.js';

/** Immutable snapshots of saved drafts, scoped by their private response parent. */
export const learningActivityResponseVersions = pgTable(
  'learning_activity_response_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    responseId: uuid('response_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    body: text('body').notNull(),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'learning_activity_response_versions_response_fk',
      columns: [t.responseId],
      foreignColumns: [learningActivityResponses.id],
    }).onDelete('cascade'),
    uniqueIndex('learning_activity_response_versions_response_revision_uniq')
      .on(t.responseId, t.revision),
    index('learning_activity_response_versions_recent_idx')
      .on(t.responseId, t.revision),
    check('learning_activity_response_versions_body_limit', sql`length(${t.body}) <= 16000`),
    check('learning_activity_response_versions_revision_positive', sql`${t.revision} > 0`),
  ],
);
