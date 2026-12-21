-- Keep review metadata on the already owner-scoped records. Both fields
-- disappear with their parent and existing records stay unreviewed.
ALTER TABLE "accounts" ADD COLUMN "statement_periods" JSONB NOT NULL DEFAULT '[]',
  ADD CONSTRAINT "statement_periods_array" CHECK (jsonb_typeof("statement_periods") = 'array');
ALTER TABLE "transaction_details" ADD COLUMN "dismissed_transfer" TEXT,
  ADD CONSTRAINT "dismissed_transfer_format" CHECK ("dismissed_transfer" ~ '^[0-9a-f]{64}$');
