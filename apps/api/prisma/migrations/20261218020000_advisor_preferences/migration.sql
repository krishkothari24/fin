-- Structured, user-approved planning assumptions. Existing profile RLS applies.
ALTER TABLE "profiles" ADD COLUMN "advisor_preferences" JSONB NOT NULL DEFAULT '{}';
