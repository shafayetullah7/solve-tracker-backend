CREATE TABLE "learning_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"guide_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"body" text NOT NULL,
	"revision" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_notes_body_limit" CHECK (length("body") <= 16000),
	CONSTRAINT "learning_notes_revision_positive" CHECK ("revision" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learning_notes_learner_node_uniq" ON "learning_notes" ("enrollment_id","node_id");--> statement-breakpoint
ALTER TABLE "learning_notes" ADD CONSTRAINT "learning_notes_node_fk" FOREIGN KEY ("guide_id","node_id") REFERENCES "learning_nodes"("guide_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "learning_notes" ADD CONSTRAINT "learning_notes_enrollment_fk" FOREIGN KEY ("guide_id","enrollment_id") REFERENCES "learning_enrollments"("guide_id","id") ON DELETE CASCADE;