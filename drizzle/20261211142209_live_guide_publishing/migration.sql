ALTER TABLE "study_guide_publication_images" DROP CONSTRAINT "study_guide_publication_images_DSS9MAKTJIoI_fkey";--> statement-breakpoint
ALTER TABLE "study_guide_publication_lessons" DROP CONSTRAINT "study_guide_publication_lessons_AzNREiC1L5Q5_fkey";--> statement-breakpoint
DROP TABLE "learning_outline_publications";--> statement-breakpoint
DROP TABLE "study_guide_publication_images";--> statement-breakpoint
DROP TABLE "study_guide_publication_lessons";--> statement-breakpoint
DROP TABLE "study_guide_publications";--> statement-breakpoint
ALTER TABLE "learning_guides" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "learning_nodes" ADD COLUMN "draft" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "learning_guides_public_catalog_idx" ON "learning_guides" ("published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "published_at" is not null and "archived_at" is null and "deleted_at" is null;--> statement-breakpoint
ALTER TABLE "learning_guides" ADD CONSTRAINT "learning_guides_public_state_check" CHECK ("published_at" is null or ("archived_at" is null and "deleted_at" is null));