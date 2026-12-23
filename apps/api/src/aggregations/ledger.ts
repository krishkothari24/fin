import { Prisma } from "@prisma/client";
import { BadRequestException } from "@nestjs/common";

export function assertRange(start?: string, end?: string) {
  for (const date of [start, end])
    if (
      date &&
      (!/^\d{4}-\d\d-\d\d$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date)
    )
      throw new BadRequestException("Invalid calendar date.");
  if (start && end && start > end) throw new BadRequestException("Start must be before the end date.");
}

/** Split rows replace their parent. Explicit user overrides win over bank labels.
 * Purchases are positive expenses. Credits on expense categories are refunds.
 * Do not treat both a card purchase and the payment of the card as spending.
 */
export function ledger(
  userId: string,
  start?: string,
  end?: string,
  accountId?: string,
  options: { allowPending?: boolean; lookup?: boolean; includeHidden?: boolean; register?: boolean } = {},
) {
  const { lookup = false, includeHidden = false, register = false } = options;
  assertRange(start, end);
  return Prisma.sql`
    WITH lines AS (
      SELECT t.id,t.date,t.name,t.authorized_date,t.purchase_time,t.pending,t.amount original_amount,t.pfc_detailed detailed,
             a.id account_id,a.name account_name,a.subtype,i.institution_name,d.note,d.tags,coalesce(t.merchant_name,t.name) merchant,a.type account_type,
             s.id split_id,s.note split_note,coalesce(d.category_override,r.category) IS NOT NULL AS customized,
             coalesce(s.amount,t.amount) amount,
             coalesce(s.category_override,d.category_override,r.category,
               CASE WHEN t.pfc_detailed IN ('LOAN_PAYMENTS_CREDIT_CARD_PAYMENT','LOAN_PAYMENTS_CREDIT_CARD_PAYMENTS')
                    THEN 'TRANSFER_OUT' ELSE t.pfc_primary END,'UNCATEGORIZED') category,
             t.currency,
             EXISTS (
                 SELECT 1 FROM transactions kept
                 WHERE kept.id=d.duplicate_of_id AND kept.id<>t.id AND kept.account_id=t.account_id
                   AND NOT kept.pending AND NOT t.pending AND kept.date=t.date AND kept.amount=t.amount
                   AND kept.currency=t.currency
                   AND lower(trim(coalesce(kept.merchant_name,kept.name)))=lower(trim(coalesce(t.merchant_name,t.name)))
               ) duplicate
      FROM transactions t
      JOIN accounts a ON a.id=t.account_id
      JOIN plaid_items i ON i.id=a.item_id
      LEFT JOIN merchant_rules r ON r.account_id=t.account_id AND r.merchant=coalesce(t.merchant_name,t.name)
      LEFT JOIN transaction_details d ON d.transaction_id=t.id
      -- If a bank corrects a split purchase, the old lines no longer
      -- reconcile. Preserve them for review but count the new parent once.
      LEFT JOIN transaction_splits s ON s.transaction_id=t.id
        AND t.amount=(SELECT sum(x.amount) FROM transaction_splits x WHERE x.transaction_id=t.id)
      WHERE i.user_id=${userId}::uuid AND (${includeHidden || register} OR NOT a.is_hidden) AND (${lookup || register || !!options.allowPending} OR NOT t.pending)
        AND (${register} OR a.type <> 'investment')
        AND (${accountId ?? null}::uuid IS NULL OR a.id=${accountId ?? null}::uuid)
        AND (((${start ?? null}::date IS NULL OR t.date>=${start ?? null}::date)
          AND (${end ?? null}::date IS NULL OR t.date<=${end ?? null}::date))
          OR (${lookup} AND t.authorized_date IS NOT NULL
          AND (${start ?? null}::date IS NULL OR t.authorized_date>=${start ?? null}::date)
          AND (${end ?? null}::date IS NULL OR t.authorized_date<=${end ?? null}::date)))
    ), ledger AS (
      SELECT *, CASE
        WHEN currency IS DISTINCT FROM 'USD' THEN 'currency'
        WHEN duplicate THEN 'duplicate'
        WHEN category IN ('TRANSFER_IN','TRANSFER_OUT','CREDIT_CARD_PAYMENT') THEN 'transfer'
        WHEN category='INCOME' OR (category IN ('UNCATEGORIZED','OTHER') AND amount<0 AND account_type='depository') THEN 'income'
        ELSE 'expense' END kind
      FROM lines
    )`;
}
