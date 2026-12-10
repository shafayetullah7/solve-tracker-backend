CREATE TABLE "study_guide_publication_images" (
	"publication_id" uuid,
	"block_id" uuid,
	"media_id" uuid NOT NULL,
	CONSTRAINT "study_guide_publication_images_pkey" PRIMARY KEY("publication_id","block_id")
);
--> statement-breakpoint
CREATE TABLE "study_guide_publication_lessons" (
	"publication_id" uuid,
	"lesson_id" uuid,
	"title" text NOT NULL,
	"blocks" jsonb NOT NULL,
	CONSTRAINT "study_guide_publication_lessons_pkey" PRIMARY KEY("publication_id","lesson_id")
);
--> statement-breakpoint
CREATE TABLE "study_guide_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"guide_id" uuid NOT NULL UNIQUE,
	"author_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"topic" text NOT NULL,
	"curriculum" jsonb NOT NULL,
	"edition" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "study_guide_publication_images_media_idx" ON "study_guide_publication_images" ("media_id");--> statement-breakpoint
CREATE INDEX "study_guide_publications_feed_idx" ON "study_guide_publications" ("published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "published_at" is not null;--> statement-breakpoint
CREATE INDEX "study_guide_publications_topic_idx" ON "study_guide_publications" ("topic","published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "published_at" is not null;--> statement-breakpoint
ALTER TABLE "study_guide_publication_images" ADD CONSTRAINT "study_guide_publication_images_DSS9MAKTJIoI_fkey" FOREIGN KEY ("publication_id") REFERENCES "study_guide_publications"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "study_guide_publication_images" ADD CONSTRAINT "study_guide_publication_images_media_id_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "study_guide_publication_lessons" ADD CONSTRAINT "study_guide_publication_lessons_AzNREiC1L5Q5_fkey" FOREIGN KEY ("publication_id") REFERENCES "study_guide_publications"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "study_guide_publications" ADD CONSTRAINT "study_guide_publications_owner_fk" FOREIGN KEY ("guide_id","author_id") REFERENCES "learning_guides"("id","owner_id") ON DELETE CASCADE;