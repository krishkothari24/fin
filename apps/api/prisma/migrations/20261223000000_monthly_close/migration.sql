ALTER TABLE "transaction_details"
  ADD COLUMN "reviewed_unmatched" TEXT,
  ADD COLUMN "reviewed_duplicate" TEXT,
  ADD COLUMN "duplicate_of_id" UUID,
  ADD CONSTRAINT "transaction_details_reviewed_unmatched_format" CHECK ("reviewed_unmatched" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "transaction_details_reviewed_duplicate_format" CHECK ("reviewed_duplicate" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "transaction_details_duplicate_not_self" CHECK ("duplicate_of_id" <> "transaction_id"),
  ADD CONSTRAINT "transaction_details_duplicate_of_id_fkey" FOREIGN KEY ("duplicate_of_id") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "transaction_details_duplicate_of_id_idx" ON "transaction_details"("duplicate_of_id");
