CREATE TABLE "learning_checklist_progress" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"guide_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"item_id" text NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learning_checklist_progress_item_uniq" ON "learning_checklist_progress" ("enrollment_id","node_id","item_id");--> statement-breakpoint
ALTER TABLE "learning_checklist_progress" ADD CONSTRAINT "learning_checklist_progress_node_fk" FOREIGN KEY ("guide_id","node_id") REFERENCES "learning_nodes"("guide_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "learning_checklist_progress" ADD CONSTRAINT "learning_checklist_progress_enrollment_fk" FOREIGN KEY ("guide_id","enrollment_id") REFERENCES "learning_enrollments"("guide_id","id") ON DELETE CASCADE;