-- Independent workers atomically replace only their own progress entry.
-- Never put provider responses, account details or tokens into this column.
ALTER TABLE "plaid_items" ADD COLUMN "sync_progress" JSONB NOT NULL DEFAULT '{}';
