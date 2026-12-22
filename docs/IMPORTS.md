# Entering and reconciling data

Create one account for each actual account. A statement and a linked account that represent the same balance will double-count it. The local workspace never asks for online banking passwords.

## Capital One card statements on a Mac

Fin can read original English, text-based US Capital One card PDFs with the Account Summary, Transactions and Fees tables. Use one card ending per batch. Keep the files on your own device. A friend can use their own copy of Fin and their own workspace without Plaid.

1. For a card already linked in the private trial, open **Accounts → Add history → Transactions** on that card. Keep the connection in place.
2. For a card without a connection, open **Import data** in the local personal workspace. Choose the existing card. If you have never added it, choose **Add account**, set the type to **Credit card**, enter **Capital One** as the institution and enter the current balance owed. Choose **Transactions**.
3. Use **Choose Capital One PDFs and an optional CSV**. Select the monthly PDFs together in one file picker. You can include one original transaction CSV for the same card. Filenames and order do not matter. The CSV header should have Transaction Date, Posted Date, Card No., Description, Category, Debit and Credit. You can also import the PDFs alone.
4. Check the last four digits, period, gaps and counts. The preview distinguishes rows found in both sources, PDF-only activity, and CSV activity outside those cycles. A repeated charge with the same dates and amount counts once per occurrence. If the export disagrees with a PDF, check the card and download dates and preview the original PDFs on their own.
5. Leave **Include missing balances on the statement closing dates** on to fill missing observations through yesterday. These are balances on the dates printed by the issuer, which can fall in the middle of the month. The statement balance can differ from today's balance. Existing observations and the current balance stay unchanged.
6. Choose **Preview import**. Review the rows, skipped dates, closing balances and destination. Check the confirmation box, then choose **Import transactions and balances** or the applicable import button. Repeating the batch adds only missing entries.

For the combined upload Fin verifies every statement's debits, credits, fees, opening and closing balances, and the link between adjacent billing cycles. It uses posting dates for the ledger and keeps the purchase dates. Card charges increase debt and payments or refunds reduce it. Dates in the existing Plaid window stay protected. A standalone CSV cannot establish coverage for days without activity. Check dates held for review before relying on totals.

Use 1–26 original unlocked PDFs (US Letter, up to 5 MB and 40 pages each, up to 60 MB together). The optional CSV must be UTF-8 and at most 1.5 MB. The extracted batch can contain up to 5,000 rows and 1.5 MB. Split larger batches by complete billing cycles. Mixed card endings, scanned statements, unsupported layouts and statements with undated interest require a separate transaction export. Preview sends normalized rows and period totals to the local app. The PDFs stay in the browser. Downloads remain outside Fin's storage.

## Statements with multiple accounts

Choose the destination in **Import into**, then upload the file or paste the CSV. For a combined export, choose **Account in statement** and check the account name, masked suffix, row count and destination before confirming. Repeat for each destination. Never mix retirement and taxable holdings in one account. A positions import replaces all holdings for that destination, so include every lot and cash position.

Fin detects common headers such as Account Number, Account Name, Account ID, Account Type, Account #, Card Number and IBAN. It groups by the original fields before masking and removes recognized account and routing columns in the browser. The preview sends only the selected rows. Rows with missing identifiers in a mixed file need to be corrected first. Keep descriptions and IDs free of sensitive identifiers. If a file uses unfamiliar headings, has preambles or footers, or lacks an account column, first export one account at a time or convert it to the matching template.

## Bank or credit card

Use **Import data → Add transaction** for an individual entry. Enter a positive magnitude and choose the type. Check **Apply to the current balance** only if the current statement balance does not already include the purchase. A debit lowers checking and increases credit card debt. Fin previews the resulting balance and applies the change once. Removing an imported entry leaves the balance unchanged. Use **Update balance** to reconcile it.

For CSV, paste or upload UTF-8 with a header. The default sign convention is negative for spending, positive for deposits or refunds. Switch the sign selector for a card statement that uses positive amounts for purchases. Separate Debit and Credit columns override that selector.

```csv
Date,Description,Amount,Category,Time,ID
2026-01-03,Corner Cafe,-8.75,Food,08:42,card-001
2026-01-03,Corner Cafe,2.50,Food,,card-002
2026-01-04,Direct Deposit,2000,Income,,pay-001
2026-01-05,Card payment,-500,Credit Card Payment,,bank-001
```

- Use YYYY-MM-DD or MM/DD/YYYY dates through today. If a file contains both **Transaction Date** and **Post Date**, Fin uses the first for the purchase and the second for monthly reports. **Authorized Date** and **Posted Date** also work. Ask Fin can find a purchase on either day.
- Times are optional, 24-hour HH:mm in the statement’s clock. Without a supplied time, search by date or merchant. Time lookups allow 30 minutes either side of a time on the selected day.
- Name, Description, Merchant and Payee are accepted. Enclose fields containing commas in double quotes. Use numeric USD amounts with up to four decimal places. Refunds should use the original purchase category. An unclassified credit to a deposit account is treated as income. A credit to a card is treated as a refund unless marked as a transfer, payment or income.
- Preview reports the number of new rows, duplicates and net movement. Its table shows the first eight changes. Confirm only after checking the direction of a purchase and a credit. CSV transaction and trade imports append history and keep the entered balance.
- Stable statement IDs are the strongest duplicate control. They are scoped by account and type. A repeated ID in one file is rejected. A previously stored ID is skipped, even if a later file changes its amount. Without an ID, Fin matches date, name, amount and time or trade fields plus an occurrence index. Identical rows within one file can be distinct purchases. Adjacent exports with multiple identical purchases may be ambiguous. Review duplicates and use a unique reference when needed.
- The limit is 1.5 MB and 5,000 data rows per import, with at most 1,000 tickers. Split large transaction or trade files. Keep a holdings snapshot together.
- Recurring estimates from files need at least three similar transactions at regular intervals. They are approximations. A card’s next statement date, APR and minimum must be updated from actual statements.

### Bank and card statements in OFX or QFX

Download one USD account at a time from your bank, then choose the matching checking, savings or credit card under **Import data → Transactions**. Use **Choose a CSV, OFX or QFX file**. For supported OFX 1.x and 2.x statement exports the browser reads posted entries, shows the last four account digits when available and omits pending entries. Review the account name, purchase and refund signs, dates, totals and duplicates before confirming.

- The reader uses the [OFX statement format](https://financialdataexchange.org/common/Uploaded%20files/OFX%20files/OFX%202.2.pdf#page=225). It uses the posted date for reporting and the optional user-initiated date for purchase searches. If the statement has no purchase time or supplies midnight, the time stays blank. The file's signed amounts take precedence over the CSV sign selector. Importing leaves the current balance unchanged.
- Only normalized transaction fields are sent to the API when you select Preview. Account and routing fields stay out of this request. A bank-provided description or memo can itself contain identifying details. The browser hashes the statement transaction ID for stable duplicate detection across repeated exports from the same institution. Avoid importing the same period from both CSV and OFX because their identifiers can differ.
- Use UTF-8 or a file marked Windows-1252. The same row and size limits apply. Split multiple accounts, review corrections or reversals, and use CSV for unsupported exports, foreign-currency conversions, loans, investment transactions and balances.

## Monthly reconciliation

After importing, use **Accounts → Check history** to inspect activity and saved balance dates by account. Use **Accounts → Review transfers** for the last 24 months, or **Cash Flow → Review transfers** to start with the selected month. Either side can be in an adjacent month. Fin looks for equal and opposite posted USD amounts on different visible accounts within three calendar days. It can match a bank withdrawal to a card credit or another deposit account, and bank activity to a brokerage cash deposit, contribution or withdrawal.

- Suggestions require a unique match in both directions among eligible entries. Fin checks unclassified entries, transfer labels and some loan payments with card payment descriptions. Pending entries, splits, merchant rules, manual categories, trades and pairs already excluded are skipped. Two unrelated payments can still coincide. Check the dates, descriptions and accounts before deciding.
- **Keep separate** saves a decision without changing totals. Open **Kept separate → Return to review** to reconsider it. A correction to either entry can bring a match back for review.
- **Confirm and exclude** rechecks the match and marks eligible bank or card entries as a card payment or internal transfer. It preserves notes, tags, account balances and investment records. No money moves. To reverse an edit, open each updated entry in **Transactions** and select **Automatic**. For an unpaired movement, you can choose **Transfer In**, **Transfer Out** or **Credit Card Payment** manually.
- **Download YYYY-MM CSV** exports one month of posted entries from visible bank, card and loan accounts. A valid split becomes separate lines sharing a transaction ID. Amount follows each account's currency with money out negative. Sum **Income USD**, **Spending USD** and **Net USD** to reconcile the overview. Transfers and non-USD lines contribute zero in these columns. Treat the file as private. It includes notes and tags, and the CSV is unencrypted.

## Merchant rules

Open a transaction and select a category. Check **Apply to past and future entries** to categorize the exact same merchant on that account. The merchant label is the bank’s merchant name when available, otherwise the description. Capitalization, spacing and store numbers matter. The selected transaction now follows the rule. Other manual overrides and explicitly categorized split lines still take priority. Changes also recalculate recurring estimates from imported transactions.

Open **Transactions → Merchant rules** to see or remove rules. Removal restores the underlying categories without deleting transactions. Use the **Uncategorized** filter to find transactions whose descriptions still need review.

## Historical balances

In **Import data**, choose the account, select **Balance history**, then upload or paste a closing balance for each day or month of interest.

```csv
Date,Balance
2025-11-30,2450.00
2025-12-31,2725.50
```

Include one USD balance per date through yesterday. Use a positive number for debt owed. The preview separates unchanged dates and corrections. Confirming changes only the specified dates. Use **Update balance** for today. Balance history leaves transactions, current holdings and tax lots unchanged.

The net worth view uses the latest known balance for each account that has begun reporting. A month with no observations has no row. Check the number of accounts before comparing months. New accounts, missing balances, deposits and withdrawals can change the total independently of investment gains.

## Brokerage, IRA or 401(k)

**Edit holdings** lets you add lots and cash or change prices. Choose the price date for the whole snapshot. An edit to one ticker’s price also changes its other lots in that account. If the account changes while you edit, reopen the editor before saving.

For CSV, provide the **entire** account snapshot, including uninvested cash. Preview shows how many existing positions will be replaced and the new total. Confirming replaces holdings for that account and sets the balance to the combined market value. Price dates are retained. The balance is recorded when you enter the snapshot. Avoid loading historical holdings over a newer statement.

```csv
Symbol,Name,Type,Quantity,Price,Cost Basis,Acquired
VTI,Total Stock Market,etf,10,300,2750,2025-03-14
VTI,Total Stock Market,etf,5,300,1550,2026-01-05
CASH,Settlement,cash,75,1,75,
```

Use a separate row for each tax lot. All lots of a ticker need the same name, type and price. Quantity supports eight decimal places and price supports six. Cost Basis is the total for that row. Leave unknown basis and acquisition dates empty. The example produces a $4,575 balance. A loss on one lot can exist even if the entire position has a gain.

To supply execution history, choose **Record activity** for one entry or **Trade history** for a CSV. Actions include buy, sell, dividend, reinvest, fee, deposit, contribution and withdrawal. Use positive share counts and the absolute settlement amount, with fees reflected in the settlement amount as appropriate. If trade Amount is blank, Fin uses Quantity × Price. Include an ID when possible.

```csv
Date,Action,Symbol,Quantity,Price,Amount,ID
2026-01-05,buy,VTI,5,310,1550,trade-001
2026-01-07,dividend,VTI,,,12.54,trade-002
```

Trading history informs activity, same-ticker purchase checks and illustrative realized gains. It never adds shares to the current snapshot. Refresh the snapshot after a trade. FIFO cannot reconstruct missing older lots, special basis adjustments, corporate actions, broker-specific lot elections or all same-day ordering. Confirm all details against broker records.

### Update prices without replacing holdings

In **Investments → Holdings**, use **Update prices** to enter a closing price once for each ticker. By default a quote updates all visible imported USD investment accounts with that ticker. Use the brokerage account selector first to limit the change. The text search only filters the holdings table. Sample, hidden and institution-linked accounts are excluded.

Select a price date through today. Leave untouched fields blank. In CSV mode, **Download held tickers** gives you a template. Supply one positive USD price per symbol and remove unused rows before uploading. Fin accepts up to six decimal places and 1,000 tickers.

```csv
Symbol,Price
VTI,301.75
VXUS,65.21
```

**Review prices** shows the previous and new balances, the tickers, shares and prices in each account. Saving updates the market value of each lot, the current account balance by that change and today's snapshot. Original quantities, purchase dates, basis, separate cash and earlier balances are preserved. The price date records when the quote was observed. A backdated quote does not rewrite past statements or returns. The app rejects future dates, dates earlier than a stored quote, changed previews and incomplete lots. A full holdings snapshot sets one price date for every row. For partial changes, use this price editor.

## Check a recent sale

Under **Investments → Tax review**, Fin checks eligible sales on visible taxable accounts from 30 days ago through today. Include historical buys and the total sale proceeds in Activity, even for tickers you no longer hold. A loss on one estimated FIFO lot can appear here even if the overall trade had a gain. Missing inventory or proceeds get a separate warning. The check includes the prior calendar year when necessary. Sales from retirement accounts are excluded.

For each flagged sale Fin looks for purchases of the same ticker within 30 days on either side, including loaded reinvestments and acquisitions in retirement or hidden accounts. One account and date appear once even when both an acquisition lot and a trade record report the same purchase. These are dates to investigate. They can include the original shares you sold. A missing or different ticker can hide relevant trades. A transaction date alone cannot establish replacement shares or deductible amounts.

**Exclude recent sales from contribution** adds flagged target tickers, including missing-history warnings, to your scenario exclusions. The general **Skip tax-review tickers** shortcut covers estimated losses on holdings and sold lots. Neither changes target weights, positions or orders. Try asking **Check recent wash-sale windows** in Ask portfolio. The evidence opens the review.

Verify actual tax lots with your broker. Check substantially identical securities, options, spousal accounts and future purchases with a qualified tax professional. For US rules see [IRS Publication 550](https://www.irs.gov/publications/p550) and [Revenue Ruling 2008-5 on IRA purchases](https://www.irs.gov/pub/irs-drop/rr-08-05.pdf).

## Investment returns

Use **Investments → Returns** for the full portfolio or a single account. Select a month, year to date or custom dates. Click a monthly row to see its opening and closing values and select a cash movement to inspect its source. Holdings and cash are included in the statement balance. **Holdings** shows the latest positions and their open gains, which can differ from a period return.

Import the closing value for the day before the start and the closing value on the last day. For a period ending today, Fin uses the latest account balance and labels the result provisional. Supply month-end values to fill the 12-month history. For accounts tracked manually, update the balance on each reporting date or load corrected historical values. An automated daily observation may simply repeat a stale account value. Always check the observations against statements.

Use **Trade history** for external cash as well as trades. Leave Symbol, Quantity and Price empty for cash movements. Provide a positive magnitude. **Deposit** and **contribution** bring money in and **withdrawal** takes money out. A cash transfer between two portfolios needs an equal withdrawal and deposit on the relevant accounts. For a transfer from checking, also mark the checking transaction as a transfer so it stays out of spending.

For example, open a test brokerage in Sample data. Paste these rows into **Balance history**.

```csv
Date,Balance
2025-05-31,100000
2025-06-30,135000
```

Then paste the cash movements into **Trade history** on the same account.

```csv
Date,Action,Amount,ID
2025-06-06,withdrawal,2000,move-01
2025-06-11,deposit,20000,move-02
```

Select that account and June 1–30, 2025. The balance grew by $35,000. Net deposits were $18,000, leaving a gain of $17,000. The period estimate is 15.31%, following the end-of-day example in the [CFA Institute GIPS handbook](https://www.gipsstandards.org/wp-content/uploads/2021/06/gips-standards-fmp-handbook.pdf#page=63).

- The Modified Dietz estimate divides gain by opening value plus weighted funding. Each signed cash flow is weighted by calendar days remaining after the flow divided by total calendar days. The result covers the chosen period without annualization. Large flows or uneven market returns can reduce accuracy.
- Purchases, sales, dividends and fees within the account affect ending value and stay inside the result. Cash activity follows the [Plaid Investments convention](https://plaid.com/docs/api/products/investments/) internally. Unsupported movements, including transfers of securities, prevent a return estimate. Check broker records. Fin does not infer an external flow from a change in value.
- Every visible USD account in the selected group needs both observations. Fin withholds the percentage for a nonpositive weighted capital base or negative account values. If no external movements are recorded, the calculation assumes none occurred. Missing or incomplete activity can materially overstate or understate returns.
- A portfolio deposit is separate from a simulated contribution in **Allocation**. A simulation does not change holdings, activity or balances. Select **Tax review** lots to model a loss sale, then model a contribution that skips those tickers. If no eligible shortfall remains, unused money stays unassigned. This check cannot establish tax treatment.

## Reading a monthly report

Open **Monthly report**, choose a month, then select a figure to see its source. The cash-flow comparison uses the preceding full month for a closed period, or the corresponding days for the month in progress. The rolling savings rate divides the sum of net cash flow by total income over the displayed window. Months without activity are gaps. A dash indicates insufficient data.

- **Account changes** uses beginning and ending observations for the same visible USD accounts. Debt is negative. The report omits manual assets without historical balances. The current net worth screen includes them.
- **Other change** is the signed balance change less net cash flow and the estimated investment gain or loss. A transfer to an untracked account, loan principal, a stale price or a missing entry can all affect it. Fin leaves it blank if a required value is missing or posted activity has an unsupported currency. It is a reconciliation prompt.
- **Budget check** applies current limits to the chosen month. **Statement checks** link to the matching records, including excluded transfers, pending activity and unsupported currencies. A transaction with a mix of split categories can contribute to more than one check.
- The report updates when you edit records. Use **Print or save PDF** to preserve a copy as it appeared that day. This file contains private information and has no app password.

## Alerts

Choose **Settings → Alerts**. Blank fields disable individual checks. Thresholds apply to visible USD accounts in this workspace. The default due window reaches seven days ahead, including the final date. A lender's overdue flag also qualifies. A recurring payment is an estimate. Review your statement because a recurring entry and a minimum payment can refer to the same expense.

Budget alerts start at 90% of the monthly limit by default. A bank balance alert uses the latest current balance of each deposit account separately. It is off until you choose a threshold. Price alerts group missing dates and prices more than seven days old by investment account, excluding cash. Change the number of days to suit your statements. Alerts are checked in the app. They do not send notifications in the background.
