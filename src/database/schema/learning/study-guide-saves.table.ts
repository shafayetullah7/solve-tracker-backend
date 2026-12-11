import { sql } from 'drizzle-orm';
import { check, index, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';
import { studyGuidePublications } from './study-guide-publications.table.js';

export const studyGuideSaves = pgTable('study_guide_saves', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  publicationId: uuid('publication_id').notNull().references(() => studyGuidePublications.id, { onDelete: 'cascade' }),
  resumeLessonId: uuid('resume_lesson_id'),
  completedLessonIds: uuid('completed_lesson_ids').array().notNull().default(sql`'{}'::uuid[]`),
  savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.publicationId] }),
  index('study_guide_saves_library_idx').on(t.userId, t.savedAt.desc(), t.publicationId.desc()),
  index('study_guide_saves_publication_idx').on(t.publicationId),
  check('study_guide_saves_completion_limit', sql`cardinality(${t.completedLessonIds}) <= 2000`),
]);
