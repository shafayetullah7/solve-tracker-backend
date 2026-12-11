CREATE TABLE "study_guide_saves" (
	"user_id" uuid,
	"publication_id" uuid,
	"resume_lesson_id" uuid,
	"completed_lesson_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "study_guide_saves_pkey" PRIMARY KEY("user_id","publication_id"),
	CONSTRAINT "study_guide_saves_completion_limit" CHECK (cardinality("completed_lesson_ids") <= 2000)
);
--> statement-breakpoint
CREATE INDEX "study_guide_saves_library_idx" ON "study_guide_saves" ("user_id","saved_at" DESC NULLS LAST,"publication_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "study_guide_saves_publication_idx" ON "study_guide_saves" ("publication_id");--> statement-breakpoint
ALTER TABLE "study_guide_saves" ADD CONSTRAINT "study_guide_saves_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "study_guide_saves" ADD CONSTRAINT "study_guide_saves_SntLfvOIzZzt_fkey" FOREIGN KEY ("publication_id") REFERENCES "study_guide_publications"("id") ON DELETE CASCADE;