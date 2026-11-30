import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, timestamp, uniqueIndex, uuid, varchar, integer } from 'drizzle-orm/pg-core';
import { learningGuides } from './learning-guides.table.js';

/**
 * Metadata only. Private owner-scoped reads exist; upload is still disabled.
 * Provider object keys are private and must never be exposed to clients.
 */
export const learningImageAssets = pgTable('learning_image_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  guideId: uuid('guide_id').notNull().references(() => learningGuides.id, { onDelete: 'cascade' }),
  storageKey: text('storage_key').notNull(),
  mimeType: varchar('mime_type', { length: 32 }).notNull(),
  byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
  sha256: varchar('sha256', { length: 64 }).notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  altText: varchar('alt_text', { length: 500 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  deletingAt: timestamp('deleting_at', { withTimezone: true }),
  uploadRequestId: uuid('upload_request_id'),
  uploadRequestHash: varchar('upload_request_hash', { length: 64 }),
}, (t) => [
  uniqueIndex('learning_image_assets_guide_id_uniq').on(t.guideId, t.id),
  uniqueIndex('learning_image_assets_storage_key_uniq').on(t.storageKey),
  index('learning_image_assets_guide_idx').on(t.guideId),
  uniqueIndex('learning_image_assets_request_uniq').on(t.guideId, t.uploadRequestId),
  check('learning_image_assets_request_pair_check', sql`(${t.uploadRequestId} is null) = (${t.uploadRequestHash} is null)`),
  check('learning_image_assets_type_check', sql`${t.mimeType} in ('image/png', 'image/jpeg', 'image/webp')`),
  check('learning_image_assets_size_check', sql`${t.byteSize} between 1 and 5242880`),
  check('learning_image_assets_dimensions_check', sql`${t.width} between 1 and 8192 and ${t.height} between 1 and 8192`),
  check('learning_image_assets_alt_check', sql`length(btrim(${t.altText})) between 1 and 500`),
  check('learning_image_assets_sha256_check', sql`length(${t.sha256}) = 64`),
  check('learning_image_assets_request_hash_check', sql`${t.uploadRequestHash} is null or ${t.uploadRequestHash} ~ '^[a-f0-9]{64}),
]);
`),
]);
