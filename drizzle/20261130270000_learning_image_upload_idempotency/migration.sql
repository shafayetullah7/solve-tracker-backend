-- A NULL request id remains valid for legacy image metadata records.
-- Unique (guide, request) claims are serialized by the owner's transaction
-- lock and guarded again by PostgreSQL for cross-process safety.
ALTER TABLE "learning_image_assets"
  ADD COLUMN "upload_request_id" uuid,
  ADD COLUMN "upload_request_hash" varchar(64);
CREATE UNIQUE INDEX "learning_image_assets_request_uniq"
  ON "learning_image_assets" ("guide_id", "upload_request_id");
ALTER TABLE "learning_image_assets"
  ADD CONSTRAINT "learning_image_assets_request_pair_check"
  CHECK (("upload_request_id" IS NULL) = ("upload_request_hash" IS NULL));
ALTER TABLE "learning_image_assets"
  ADD CONSTRAINT "learning_image_assets_request_hash_check"
  CHECK ("upload_request_hash" IS NULL OR "upload_request_hash" ~ '^[a-f0-9]{64}$');
