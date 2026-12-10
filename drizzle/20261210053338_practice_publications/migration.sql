CREATE TABLE "practice_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"topic_id" uuid NOT NULL UNIQUE,
	"author_id" uuid NOT NULL,
	"title" text NOT NULL,
	"topic_key" text NOT NULL,
	"description" text NOT NULL,
	"problems" jsonb NOT NULL,
	"problem_count" integer NOT NULL,
	"platforms" jsonb NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "practice_publications_feed_idx" ON "practice_publications" ("published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "published_at" is not null;--> statement-breakpoint
CREATE INDEX "practice_publications_topic_idx" ON "practice_publications" ("topic_key","published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "published_at" is not null;--> statement-breakpoint
CREATE INDEX "practice_publications_author_idx" ON "practice_publications" ("author_id","published_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "practice_publications" ADD CONSTRAINT "practice_publications_topic_id_topics_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "practice_publications" ADD CONSTRAINT "practice_publications_author_id_users_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE;