# Try Fin in five minutes

Follow the [Mac setup steps](../README.md#try-fin-on-a-mac). Use fictional accounts throughout the preview. Choose **Open Fin.command** for the local app and leave the separate bank trial closed.

## Explore the sample data

1. On **Overview**, go back one month. What changed?
2. Open **Reports → Spending**. Choose a category and follow it to the transactions behind the total.
3. In **Ask Fin**, ask “How am I doing this month?” and open a source to check the answer.

## Try an import if you like

Choose **Use my data** and create a separate test workspace with a new password of at least 12 characters. Use a password you have never used elsewhere.

1. Open **Import data → Add account**. Choose **Checking**, enter **Demo Bank** and **Practice Checking**, set the current balance to **$790** and save.
2. Select [Practice.csv](Practice.csv) from the `docs` folder. Preview the six rows, then choose **Import rows**.
3. Open **Reports → Monthly report** and select **November 2026**.

| Check | Expected |
| --- | ---: |
| Income | $1,200 |
| Spending | $60 |
| Net cash flow | $1,140 |

Both $35 Market purchases count. The $10 refund reduces spending. Open the exclusions to see the transfer and card payment. Preview the same file again and Fin should offer **0 of 6** rows to import.

**Lock workspace** takes you back to the sign-in screen. Choose **Explore with sample data** to return to the fictional dashboard.

## Finish

Double-click **Stop Fin.command** in the same folder. Reopening that copy keeps your test data. The hidden `.fin-local` folder contains local records and keys. Keep it private.

If anything was confusing, share the screen name and what you expected to happen. Leave out logs, screenshots with personal details, passwords and bank files.
