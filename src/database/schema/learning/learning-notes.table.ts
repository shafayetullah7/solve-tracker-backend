import { sql } from 'drizzle-orm';
import { bigint, check, foreignKey, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { learningNodes } from './learning-nodes.table.js';
import { learningEnrollments } from './learning-enrollments.table.js';

/** Private learner note scoped to a stable node, never to replaceable authored blocks. */
export const learningNotes = pgTable(
  'learning_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    guideId: uuid('guide_id').notNull(),
    nodeId: uuid('node_id').notNull(),
    enrollmentId: uuid('enrollment_id').notNull(),
    body: text('body').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'learning_notes_node_fk',
      columns: [t.guideId, t.nodeId],
      foreignColumns: [learningNodes.guideId, learningNodes.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'learning_notes_enrollment_fk',
      columns: [t.guideId, t.enrollmentId],
      foreignColumns: [learningEnrollments.guideId, learningEnrollments.id],
    }).onDelete('cascade'),
    uniqueIndex('learning_notes_learner_node_uniq').on(t.enrollmentId, t.nodeId),
    check('learning_notes_body_limit', sql`length(${t.body}) <= 16000`),
    check('learning_notes_revision_positive', sql`${t.revision} > 0`),
  ],
);
