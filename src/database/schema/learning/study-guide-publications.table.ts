import { foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { media } from '../media/media.table.js';
import { learningGuides } from './learning-guides.table.js';

export type PublicCurriculumNode = { id: string; parentId: string | null; title: string };
export type PublicLessonBlock = { id: string; type: string; payload: Record<string, unknown> };

export const studyGuidePublications = pgTable('study_guide_publications', {
  id: uuid().primaryKey().defaultRandom(),
  guideId: uuid('guide_id').notNull().unique(),
  authorId: uuid('author_id').notNull(),
  title: text().notNull(),
  description: text().notNull(),
  topic: text().notNull(),
  curriculum: jsonb().$type<PublicCurriculumNode[]>().notNull(),
  edition: integer().notNull(),
  fingerprint: text().notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }),
}, (t) => [
  foreignKey({
    name: 'study_guide_publications_owner_fk',
    columns: [t.guideId, t.authorId],
    foreignColumns: [learningGuides.id, learningGuides.ownerId],
  }).onDelete('cascade'),
  index('study_guide_publications_feed_idx').on(t.publishedAt.desc(), t.id.desc())
    .where(sql`${t.publishedAt} is not null`),
  index('study_guide_publications_topic_idx').on(t.topic, t.publishedAt.desc(), t.id.desc())
    .where(sql`${t.publishedAt} is not null`),
  index('study_guide_publications_author_idx').on(t.authorId, t.publishedAt.desc(), t.id.desc())
    .where(sql`${t.publishedAt} is not null`),
]);

export const studyGuidePublicationLessons = pgTable('study_guide_publication_lessons', {
  publicationId: uuid('publication_id').notNull().references(() => studyGuidePublications.id, { onDelete: 'cascade' }),
  lessonId: uuid('lesson_id').notNull(),
  title: text().notNull(),
  blocks: jsonb().$type<PublicLessonBlock[]>().notNull(),
}, (t) => [primaryKey({ columns: [t.publicationId, t.lessonId] })]);

export const studyGuidePublicationImages = pgTable('study_guide_publication_images', {
  publicationId: uuid('publication_id').notNull().references(() => studyGuidePublications.id, { onDelete: 'cascade' }),
  blockId: uuid('block_id').notNull(),
  mediaId: uuid('media_id').notNull().references(() => media.id, { onDelete: 'restrict' }),
}, (t) => [
  primaryKey({ columns: [t.publicationId, t.blockId] }),
  index('study_guide_publication_images_media_idx').on(t.mediaId),
]);
