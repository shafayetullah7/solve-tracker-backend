CREATE TABLE "learning_activity_response_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "response_id" uuid NOT NULL,
  "revision" bigint NOT NULL,
  "body" text NOT NULL,
  "saved_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "learning_activity_response_versions_body_limit" CHECK (length("body") <= 16000),
  CONSTRAINT "learning_activity_response_versions_revision_positive" CHECK ("revision" > 0)
);
ALTER TABLE "learning_activity_response_versions" ADD CONSTRAINT "learning_activity_response_versions_response_fk"
  FOREIGN KEY ("response_id") REFERENCES "learning_activity_responses"("id") ON DELETE CASCADE;
CREATE UNIQUE INDEX "learning_activity_response_versions_response_revision_uniq"
  ON "learning_activity_response_versions" ("response_id", "revision");
CREATE INDEX "learning_activity_response_versions_recent_idx"
  ON "learning_activity_response_versions" ("response_id", "revision");
