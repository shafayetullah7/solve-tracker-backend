import { sql } from 'drizzle-orm';
import { bigint, check, foreignKey, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { learningNodes } from './learning-nodes.table.js';
import { learningEnrollments } from './learning-enrollments.table.js';

/**
 * One private draft per enrolled learner and stable activity identity.
 * Block rows are replaced by content saves; drafts must not depend on block IDs.
 * Deliberately independent of learning_node_progress and quiz attempts.
 */
export const learningActivityResponses = pgTable(
  'learning_activity_responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    guideId: uuid('guide_id').notNull(),
    nodeId: uuid('node_id').notNull(),
    activityId: uuid('activity_id').notNull(),
    enrollmentId: uuid('enrollment_id').notNull(),
    body: text('body').notNull().default(''),
    revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'learning_activity_responses_node_fk',
      columns: [t.guideId, t.nodeId],
      foreignColumns: [learningNodes.guideId, learningNodes.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'learning_activity_responses_enrollment_fk',
      columns: [t.guideId, t.enrollmentId],
      foreignColumns: [learningEnrollments.guideId, learningEnrollments.id],
    }).onDelete('cascade'),
    uniqueIndex('learning_activity_responses_learner_activity_uniq').on(t.enrollmentId, t.nodeId, t.activityId),
    check('learning_activity_responses_body_limit', sql`length(${t.body}) <= 16000`),
    check('learning_activity_responses_revision_positive', sql`${t.revision} > 0`),
  ],
);
