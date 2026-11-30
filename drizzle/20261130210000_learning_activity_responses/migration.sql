CREATE TABLE "learning_activity_responses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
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
ALTER TABLE "learning_activity_responses"
  ADD CONSTRAINT "learning_activity_responses_node_fk"
  FOREIGN KEY ("guide_id", "node_id") REFERENCES "learning_nodes"("guide_id", "id") ON DELETE CASCADE;
ALTER TABLE "learning_activity_responses"
  ADD CONSTRAINT "learning_activity_responses_enrollment_fk"
  FOREIGN KEY ("guide_id", "enrollment_id") REFERENCES "learning_enrollments"("guide_id", "id") ON DELETE CASCADE;
CREATE UNIQUE INDEX "learning_activity_responses_learner_activity_uniq"
  ON "learning_activity_responses" ("enrollment_id", "node_id", "activity_id");
