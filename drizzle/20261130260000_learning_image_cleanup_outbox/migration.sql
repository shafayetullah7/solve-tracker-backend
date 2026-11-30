-- The outbox has NO foreign key to a guide or user. This deliberately
-- survives cascading hard deletes of an account and all its guides.
CREATE TABLE "learning_image_cleanup_outbox" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "storage_key" text NOT NULL UNIQUE,
  "queued_at" timestamp with time zone NOT NULL DEFAULT now(),
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error_at" timestamp with time zone,
  CONSTRAINT "learning_image_cleanup_outbox_attempts_check" CHECK ("attempts" >= 0),
  CONSTRAINT "learning_image_cleanup_outbox_key_check" CHECK ("storage_key" ~ '^[a-f0-9]{32}$')
);
CREATE INDEX "learning_image_cleanup_outbox_queued_idx"
  ON "learning_image_cleanup_outbox" ("queued_at");

-- Trigger executes inside the same transaction as the metadata removal.
-- On transaction rollback, both the removal and the outbox entry roll back.
-- On DELETE CASCADE, the key survives because the outbox has no guide FK.
CREATE FUNCTION learning_enqueue_deleted_image_object()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO learning_image_cleanup_outbox ("storage_key")
  VALUES (OLD.storage_key)
  ON CONFLICT ("storage_key") DO NOTHING;
  RETURN OLD;
END;
$$;
CREATE TRIGGER learning_image_assets_enqueue_cleanup
  AFTER DELETE ON learning_image_assets
  FOR EACH ROW EXECUTE FUNCTION learning_enqueue_deleted_image_object();
