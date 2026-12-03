ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "pending_registrations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "email" text NOT NULL,
  "name" text NOT NULL,
  "handle" text,
  "password_hash" text NOT NULL,
  "challenge_digest" text NOT NULL UNIQUE,
  "initiator_digest" text NOT NULL,
  "challenge_expires_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "sent_at" timestamp with time zone,
  "send_count" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "pending_registrations_email_idx" ON "pending_registrations" ("email");
--> statement-breakpoint
CREATE INDEX "pending_registrations_expiry_idx" ON "pending_registrations" ("expires_at");
--> statement-breakpoint
CREATE TABLE "email_verification_challenges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "session_id" uuid NOT NULL,
  "challenge_digest" text NOT NULL UNIQUE,
  "initiator_digest" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "email_verification_challenges_user_idx" ON "email_verification_challenges" ("user_id");