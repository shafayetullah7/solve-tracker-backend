CREATE TABLE "learning_outline_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"guide_id" uuid NOT NULL UNIQUE,
	"author_id" uuid NOT NULL,
	"title" text NOT NULL,
	"topic_key" text NOT NULL,
	"goal" text NOT NULL,
	"milestone_ids" jsonb NOT NULL,
	"milestones" jsonb NOT NULL,
	"resources" jsonb NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "learning_outline_feed_idx" ON "learning_outline_publications" ("published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "published_at" is not null;--> statement-breakpoint
CREATE INDEX "learning_outline_topic_idx" ON "learning_outline_publications" ("topic_key","published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "published_at" is not null;--> statement-breakpoint
CREATE INDEX "learning_outline_author_idx" ON "learning_outline_publications" ("author_id","published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "published_at" is not null;--> statement-breakpoint
ALTER TABLE "learning_outline_publications" ADD CONSTRAINT "learning_outline_publications_guide_owner_fk" FOREIGN KEY ("guide_id","author_id") REFERENCES "learning_guides"("id","owner_id") ON DELETE CASCADE;