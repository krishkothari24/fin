-- The Investments API permits missing units and cash amounts. Unknown fields
-- must not be coerced to zero. Compare-and-swap a version when committing a
-- snapshot so a concurrent slow response cannot replace a newer one.
ALTER TABLE "holdings" ALTER COLUMN "quantity" DROP NOT NULL;
ALTER TABLE "investment_transactions" ALTER COLUMN "amount" DROP NOT NULL;
ALTER TABLE "plaid_items" ADD COLUMN "investment_sync_version" INTEGER NOT NULL DEFAULT 0;
-- Retain the last payload for records withdrawn from a complete date-range
-- response. A later reappearance revives the same local record and deep link.
ALTER TABLE "investment_transactions" ADD COLUMN "removed_at" TIMESTAMP(3);
