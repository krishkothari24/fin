-- Only new bank/card Links record their requested window. A missing value in
-- an existing guided trial means the original 30-day Link request.
ALTER TABLE "plaid_items" ADD COLUMN "transactions_days_requested" INTEGER;
