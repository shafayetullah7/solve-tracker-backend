import { foreignKey, index, pgTable, uuid } from 'drizzle-orm/pg-core';
import { media } from '../media/media.table.js';
import { learningBlocks } from './learning-blocks.table.js';
import { learningGuides } from './learning-guides.table.js';

/**
 * One persistent media reference per authored image block.
 * A media row cannot be deleted while any active or recoverable lesson block
 * still references it. Gallery/avatar usage_count remains independent.
 */
export const learningMediaLinks = pgTable('learning_media_links', {
  blockId: uuid('block_id').primaryKey(),
  guideId: uuid('guide_id').notNull(),
  mediaId: uuid('media_id').notNull(),
}, (t) => [
  foreignKey({
    name: 'learning_media_links_block_fk',
    columns: [t.guideId, t.blockId],
    foreignColumns: [learningBlocks.guideId, learningBlocks.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'learning_media_links_guide_fk',
    columns: [t.guideId],
    foreignColumns: [learningGuides.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'learning_media_links_media_fk',
    columns: [t.mediaId],
    foreignColumns: [media.id],
  }).onDelete('restrict'),
  index('learning_media_links_media_idx').on(t.mediaId),
]);

export type LearningMediaLink = typeof learningMediaLinks.$inferSelect;
