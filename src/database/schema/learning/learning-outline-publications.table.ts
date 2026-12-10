import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { learningGuides } from './learning-guides.table.js';

export const learningOutlinePublications = pgTable(
  'learning_outline_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    guideId: uuid('guide_id').notNull().unique(),
    authorId: uuid('author_id').notNull(),
    title: text('title').notNull(),
    topicKey: text('topic_key').notNull(),
    goal: text('goal').notNull(),
    milestoneIds: jsonb('milestone_ids').$type<string[]>().notNull(),
    milestones: jsonb('milestones').$type<string[]>().notNull(),
    resources: jsonb('resources').$type<string[]>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'learning_outline_publications_guide_owner_fk',
      columns: [t.guideId, t.authorId],
      foreignColumns: [learningGuides.id, learningGuides.ownerId],
    }).onDelete('cascade'),
    index('learning_outline_feed_idx')
      .on(t.publishedAt.desc(), t.id.desc())
      .where(sql`${t.publishedAt} is not null`),
    index('learning_outline_topic_idx')
      .on(t.topicKey, t.publishedAt.desc(), t.id.desc())
      .where(sql`${t.publishedAt} is not null`),
    index('learning_outline_author_idx')
      .on(t.authorId, t.publishedAt.desc(), t.id.desc())
      .where(sql`${t.publishedAt} is not null`),
  ],
);
