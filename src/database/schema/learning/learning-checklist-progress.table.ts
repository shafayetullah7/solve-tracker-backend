import { foreignKey, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { learningNodes } from './learning-nodes.table.js';
import { learningEnrollments } from './learning-enrollments.table.js';

/** Checked item identities survive authored block replacement and reordering. */
export const learningChecklistProgress = pgTable('learning_checklist_progress', {
  id: uuid('id').primaryKey().defaultRandom(),
  guideId: uuid('guide_id').notNull(),
  nodeId: uuid('node_id').notNull(),
  enrollmentId: uuid('enrollment_id').notNull(),
  itemId: text('item_id').notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  foreignKey({
    name: 'learning_checklist_progress_node_fk',
    columns: [t.guideId, t.nodeId],
    foreignColumns: [learningNodes.guideId, learningNodes.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'learning_checklist_progress_enrollment_fk',
    columns: [t.guideId, t.enrollmentId],
    foreignColumns: [learningEnrollments.guideId, learningEnrollments.id],
  }).onDelete('cascade'),
  uniqueIndex('learning_checklist_progress_item_uniq').on(t.enrollmentId, t.nodeId, t.itemId),
]);
