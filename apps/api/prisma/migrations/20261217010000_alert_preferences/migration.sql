-- Evaluated on request, using the same RLS-protected profile as portfolio targets.
ALTER TABLE "profiles" ADD COLUMN "alert_preferences" JSONB NOT NULL DEFAULT '{}';
