import { Transaction, TransactionDetail, TransactionSplit } from "@prisma/client";
import { TransactionDto } from "@fin/shared";

type TransactionWithDetail = Transaction & {
  detail?: TransactionDetail | null;
  splits?: TransactionSplit[];
};

/** Map a persisted Transaction (+ optional user edits) to the API DTO. Pure. */
export function toTransactionDto(
  t: TransactionWithDetail,
  ruleCategory: string | null = null,
): TransactionDto {
  const original = ["LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENTS"].includes(
    t.pfcDetailed ?? "",
  )
    ? "TRANSFER_OUT"
    : t.pfcPrimary;
  return {
    id: t.id,
    ruleCategory,
    categoryOverride: t.detail?.categoryOverride ?? null,
    accountId: t.accountId,
    amount: t.amount.toString(), // Plaid sign: positive = money out
    currency: t.currency,
    date: t.date.toISOString().slice(0, 10), // @db.Date -> YYYY-MM-DD
    purchaseTime: t.purchaseTime ?? null,
    authorizedDate: t.authorizedDate?.toISOString().slice(0, 10) ?? null,
    name: t.name,
    merchantName: t.merchantName,
    pending: t.pending,
    category: { primary: t.detail?.categoryOverride ?? ruleCategory ?? original, detailed: t.pfcDetailed },
    note: t.detail?.note ?? null,
    tags: t.detail?.tags ?? [],
    splits: (t.splits ?? []).map((s) => ({
      id: s.id,
      amount: s.amount.toString(),
      category: s.categoryOverride,
      note: s.note,
    })),
  };
}
