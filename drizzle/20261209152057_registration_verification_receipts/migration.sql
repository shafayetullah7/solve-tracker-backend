CREATE TABLE "registration_verification_receipts" (
	"registration_id" uuid PRIMARY KEY,
	"challenge_digest" text NOT NULL,
	"initiator_digest" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "registration_verification_receipts_expiry_idx" ON "registration_verification_receipts" ("expires_at");