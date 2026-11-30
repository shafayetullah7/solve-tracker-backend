ALTER TYPE "learning_block_type" ADD VALUE 'image';--> statement-breakpoint
CREATE TABLE "learning_activity_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"guide_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"revision" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_activity_responses_body_limit" CHECK (length("body") <= 16000),
	CONSTRAINT "learning_activity_responses_revision_positive" CHECK ("revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "learning_activity_response_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"response_id" uuid NOT NULL,
	"revision" bigint NOT NULL,
	"body" text NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_activity_response_versions_body_limit" CHECK (length("body") <= 16000),
	CONSTRAINT "learning_activity_response_versions_revision_positive" CHECK ("revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "learning_media_links" (
	"block_id" uuid PRIMARY KEY,
	"guide_id" uuid NOT NULL,
	"media_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learning_activity_responses_learner_activity_uniq" ON "learning_activity_responses" ("enrollment_id","node_id","activity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "learning_activity_response_versions_response_revision_uniq" ON "learning_activity_response_versions" ("response_id","revision");--> statement-breakpoint
CREATE INDEX "learning_activity_response_versions_recent_idx" ON "learning_activity_response_versions" ("response_id","revision");--> statement-breakpoint
CREATE INDEX "learning_media_links_media_idx" ON "learning_media_links" ("media_id");--> statement-breakpoint
ALTER TABLE "learning_activity_responses" ADD CONSTRAINT "learning_activity_responses_node_fk" FOREIGN KEY ("guide_id","node_id") REFERENCES "learning_nodes"("guide_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "learning_activity_responses" ADD CONSTRAINT "learning_activity_responses_enrollment_fk" FOREIGN KEY ("guide_id","enrollment_id") REFERENCES "learning_enrollments"("guide_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "learning_activity_response_versions" ADD CONSTRAINT "learning_activity_response_versions_response_fk" FOREIGN KEY ("response_id") REFERENCES "learning_activity_responses"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "learning_media_links" ADD CONSTRAINT "learning_media_links_block_fk" FOREIGN KEY ("guide_id","block_id") REFERENCES "learning_blocks"("guide_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "learning_media_links" ADD CONSTRAINT "learning_media_links_guide_fk" FOREIGN KEY ("guide_id") REFERENCES "learning_guides"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "learning_media_links" ADD CONSTRAINT "learning_media_links_media_fk" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE RESTRICT;