-- Shared Cloudinary media references for authored learning image blocks.
-- Existing local asset records are intentionally retained for a separate,
-- verified backfill. Do not delete historical image assets in this migration.
CREATE TABLE "learning_media_links" (
  "block_id" uuid PRIMARY KEY NOT NULL,
  "guide_id" uuid NOT NULL,
  "media_id" uuid NOT NULL,
  CONSTRAINT "learning_media_links_block_fk"
    FOREIGN KEY ("guide_id", "block_id")
    REFERENCES "learning_blocks" ("guide_id", "id") ON DELETE CASCADE,
  CONSTRAINT "learning_media_links_guide_fk"
    FOREIGN KEY ("guide_id")
    REFERENCES "learning_guides" ("id") ON DELETE CASCADE,
  CONSTRAINT "learning_media_links_media_fk"
    FOREIGN KEY ("media_id")
    REFERENCES "media" ("id") ON DELETE RESTRICT
);
CREATE INDEX "learning_media_links_media_idx"
  ON "learning_media_links" ("media_id");
