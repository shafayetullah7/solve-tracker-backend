-- Add an explicit Cloudinary delivery class without changing existing
-- avatar/gallery records or the two-slot media usage_count contract.
-- Existing media is public; only new authenticated uploads should set
-- delivery_type='authenticated'. Do not relabel old public assets.
ALTER TABLE "media"
  ADD COLUMN "delivery_type" text NOT NULL DEFAULT 'upload';
ALTER TABLE "media"
  ADD CONSTRAINT "media_delivery_type_check"
  CHECK ("delivery_type" IN ('upload', 'authenticated'));
