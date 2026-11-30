CREATE TABLE "learning_image_assets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "guide_id" uuid NOT NULL,
  "storage_key" text NOT NULL,
  "mime_type" varchar(32) NOT NULL,
  "byte_size" bigint NOT NULL,
  "sha256" varchar(64) NOT NULL,
  "width" integer NOT NULL,
  "height" integer NOT NULL,
  "alt_text" varchar(500) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "learning_image_assets_type_check" CHECK ("mime_type" in ('image/png', 'image/jpeg', 'image/webp')),
  CONSTRAINT "learning_image_assets_size_check" CHECK ("byte_size" between 1 and 5242880),
  CONSTRAINT "learning_image_assets_dimensions_check" CHECK ("width" between 1 and 8192 and "height" between 1 and 8192),
  CONSTRAINT "learning_image_assets_alt_check" CHECK (length(btrim("alt_text")) between 1 and 500),
  CONSTRAINT "learning_image_assets_sha256_check" CHECK (length("sha256") = 64)
);
ALTER TABLE "learning_image_assets" ADD CONSTRAINT "learning_image_assets_guide_fk"
  FOREIGN KEY ("guide_id") REFERENCES "learning_guides"("id") ON DELETE CASCADE;
CREATE UNIQUE INDEX "learning_image_assets_guide_id_uniq" ON "learning_image_assets" ("guide_id", "id");
CREATE UNIQUE INDEX "learning_image_assets_storage_key_uniq" ON "learning_image_assets" ("storage_key");
CREATE INDEX "learning_image_assets_guide_idx" ON "learning_image_assets" ("guide_id");
