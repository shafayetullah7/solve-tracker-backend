import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';
import { topics } from './topics.table.js';

export type PublishedProblem = {
  id: string;
  title: string;
  url: string;
  normalizedUrl: string;
  platformSlug: string;
  platformProblemId: string | null;
  difficulty: string | null;
  rating: number | null;
};

export const practicePublications = pgTable(
  'practice_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    topicId: uuid('topic_id')
      .notNull()
      .unique()
      .references(() => topics.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    topicKey: text('topic_key').notNull(),
    description: text('description').notNull(),
    problems: jsonb('problems').$type<PublishedProblem[]>().notNull(),
    problemCount: integer('problem_count').notNull(),
    platforms: jsonb('platforms').$type<string[]>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
  },
  (t) => [
    index('practice_publications_feed_idx')
      .on(t.publishedAt.desc(), t.id.desc())
      .where(sql`${t.publishedAt} is not null`),
    index('practice_publications_topic_idx')
      .on(t.topicKey, t.publishedAt.desc(), t.id.desc())
      .where(sql`${t.publishedAt} is not null`),
    index('practice_publications_author_idx').on(
      t.authorId,
      t.publishedAt.desc(),
      t.id.desc(),
    ),
  ],
);
