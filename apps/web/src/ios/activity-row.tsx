import { accountLabel } from "@/lib/account-label";
import { useRef, useState } from "react";
import { Link } from "react-router";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Check,
  ChevronDown,
  ChevronRight,
  PencilLine,
  Sparkles,
  Split,
  Trash2,
  X,
} from "lucide-react";
import { PLAID_PRIMARY_CATEGORIES, type TransactionDto } from "@fin/shared";
import { CategoryIcon } from "@/components/category-icon";
import { activityDate } from "./activity-date";
import { useTransactionEditor } from "@/hooks/use-transaction-editor";
import { SplitForm } from "@/components/transactions/transaction-row-detail";
import { categoryLabel } from "@/lib/categories";
import { formatDate, signedTransactionAmount } from "@/lib/format";
import { useRecentTransactions } from "@/lib/queries";
import { PhoneSheet } from "./sheet";

const categories = [...PLAID_PRIMARY_CATEGORIES].sort((a, b) =>
  categoryLabel(a).localeCompare(categoryLabel(b)),
);

function Editor({
  tx,
  close,
  trigger,
}: {
  tx: TransactionDto;
  close: () => void;
  trigger: React.RefObject<HTMLButtonElement | null>;
}) {
  const {
    note,
    setNote,
    tagInput,
    setTagInput,
    tags,
    setTags,
    categoryOverride,
    setCategoryOverride,
    useMerchantRule,
    setUseMerchantRule,
    splitDialogOpen,
    setSplitDialogOpen,
    accounts,
    invalidSplits,
    imported,
    remove,
    saveMutation,
    addTag,
  } = useTransactionEditor(tx, close);
  const [picking, setPicking] = useState(false);
  const account = accounts?.find((a) => a.id === tx.accountId);
  const busy = remove.isPending || saveMutation.isPending;
  const dirty =
    note !== (tx.note ?? "") ||
    !!tagInput.trim() ||
    categoryOverride !== (tx.categoryOverride ?? "") ||
    useMerchantRule ||
    JSON.stringify(tags) !== JSON.stringify(tx.tags);
  const automatic =
    tx.ruleCategory || (!tx.categoryOverride && tx.category.primary) || "";
  const chosen = categoryOverride || automatic;
  const ruleAllowed = categories.some((c) => c === categoryOverride);
  const merchant = tx.merchantName || tx.name;
  const amount = signedTransactionAmount(tx.amount, tx.currency).text;
  const error = remove.error ?? saveMutation.error;
  const sheetTitle = picking
    ? "Choose category"
    : splitDialogOpen
      ? "Split transaction"
      : "Transaction";

  function dismiss() {
    if (busy) return;
    if (picking) setPicking(false);
    else if (splitDialogOpen) setSplitDialogOpen(false);
    else if (
      !dirty ||
      window.confirm("Discard your changes to this transaction?")
    )
      close();
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    >
      <PhoneSheet
        key={sheetTitle}
        title={sheetTitle}
        closeLabel={
          picking
            ? "Cancel category change"
            : splitDialogOpen
              ? "Close split editor"
              : "Close transaction"
        }
        dismiss={dismiss}
        returnFocus={trigger}
        footer={
          !picking &&
          !splitDialogOpen && (
            <>
              {error && (
                <p role="alert" className="text-danger">
                  {error.message}
                </p>
              )}
              <button
                type="button"
                className="fin-key"
                disabled={busy}
                onClick={() => {
                  if (dirty) saveMutation.mutate();
                  else close();
                }}
              >
                {saveMutation.isPending
                  ? "Saving…"
                  : dirty
                    ? "Save changes"
                    : "Done"}
              </button>
            </>
          )
        }
      >
        {picking ? (
          <div
            className="panel category-options"
            role="group"
            aria-label="Categories"
          >
            {["", ...categories].map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={key === categoryOverride}
                onClick={() => {
                  setCategoryOverride(key);
                  setUseMerchantRule(false);
                  setPicking(false);
                }}
              >
                <CategoryIcon
                  category={key || automatic || "UNCATEGORIZED"}
                  size={32}
                />
                {key
                  ? categoryLabel(key)
                  : "Automatic" +
                    (automatic ? " · " + categoryLabel(automatic) : "")}
                {key === categoryOverride && <Check size={18} aria-hidden />}
              </button>
            ))}
          </div>
        ) : splitDialogOpen ? (
          <>
            <p className="mb-4 text-sm text-text-muted">
              {tx.name} · {amount}
            </p>
            <SplitForm tx={tx} onClose={() => setSplitDialogOpen(false)} />
          </>
        ) : (
          <div className="phone-edit">
            <div className="edit-summary">
              <strong>{tx.name}</strong>
              <b className={Number(tx.amount) < 0 ? "text-success" : undefined}>
                {amount}
              </b>
              {account && (
                <span>{accountLabel(account.name, account.mask)}</span>
              )}
              <span>
                {tx.pending && (
                  <strong className="text-alert">Pending · </strong>
                )}
                {formatDate(tx.date)}
                {tx.purchaseTime ? " · " + tx.purchaseTime : ""}
              </span>
              {tx.authorizedDate && tx.authorizedDate !== tx.date && (
                <span>Authorized {formatDate(tx.authorizedDate)}</span>
              )}
            </div>
            <section className="panel edit-fields">
              <button
                type="button"
                className="edit-category"
                onClick={() => setPicking(true)}
              >
                <CategoryIcon category={chosen || "UNCATEGORIZED"} size={41} />
                <span>
                  <small>
                    {tx.splits.length ? "Default split category" : "Category"}
                    {!categoryOverride && tx.ruleCategory
                      ? " · Merchant rule"
                      : ""}
                  </small>
                  <strong>
                    {chosen ? categoryLabel(chosen) : "Automatic"}
                  </strong>
                </span>
                <ChevronRight size={19} aria-hidden />
              </button>
              {ruleAllowed && (
                <label className="edit-rule">
                  <input
                    type="checkbox"
                    checked={useMerchantRule}
                    onChange={(e) => setUseMerchantRule(e.target.checked)}
                  />
                  <span>
                    Apply to past and future “{merchant}” transactions on this
                    account
                    {useMerchantRule && (
                      <small>
                        Matches the exact merchant. Other manual edits and split
                        categories stay in place.
                      </small>
                    )}
                  </span>
                </label>
              )}
              <details open={!!tx.note || tx.tags.length > 0}>
                <summary>
                  <PencilLine size={19} aria-hidden />
                  Notes &amp; tags
                  <ChevronDown size={18} aria-hidden />
                </summary>
                <textarea
                  className="input"
                  aria-label="Note"
                  placeholder="Add a note"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="edit-tags">
                  {tags.map((t, i) => (
                    <button
                      key={i}
                      type="button"
                      aria-label={"Remove tag " + t}
                      onClick={() => setTags(tags.filter((x) => x !== t))}
                    >
                      {t} <X size={14} aria-hidden />
                    </button>
                  ))}
                  <input
                    className="input"
                    aria-label="Add a tag"
                    placeholder="Add a tag"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onBlur={addTag}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                  />
                </div>
              </details>
              {invalidSplits && (
                <p className="text-alert">
                  The amount changed. Reports count the full amount until you
                  fix or clear the split.
                </p>
              )}
              <button type="button" onClick={() => setSplitDialogOpen(true)}>
                <Split size={19} aria-hidden />
                {tx.splits.length
                  ? "Edit split (" + tx.splits.length + ")"
                  : "Split transaction"}
                <ChevronRight size={18} aria-hidden />
              </button>
            </section>
            <div className="edit-tools">
              <Link
                to="/ask"
                state={{
                  question:
                    'Tell me about "' +
                    merchant +
                    '" on ' +
                    (tx.authorizedDate ?? tx.date) +
                    (tx.purchaseTime ? " at " + tx.purchaseTime : ""),
                }}
                onClick={(e) => {
                  if (
                    dirty &&
                    !window.confirm("Discard your changes and open Ask Fin?")
                  )
                    e.preventDefault();
                }}
              >
                <Sparkles size={17} aria-hidden /> Ask Fin
              </Link>
              {imported && (
                <button
                  type="button"
                  className="text-danger"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Remove this transaction and its edits? Your account balance stays unchanged.",
                      )
                    )
                      remove.mutate();
                  }}
                >
                  <Trash2 size={17} aria-hidden />
                  Remove entry
                </button>
              )}
            </div>
          </div>
        )}
      </PhoneSheet>
    </Dialog.Root>
  );
}

export function ActivityRow({
  tx,
  category,
  recent,
  initialOpen,
}: {
  tx: TransactionDto;
  category?: string;
  recent?: boolean;
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(!!initialOpen);
  const trigger = useRef<HTMLButtonElement>(null);
  const amount = tx.matchedAmount ?? tx.amount;
  const partial = Number(amount) !== Number(tx.amount);
  const key = category || tx.category.primary || "UNCATEGORIZED";
  return (
    <>
      <button
        type="button"
        className="activity-row"
        ref={trigger}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <CategoryIcon category={key} size={36} />
        <span className="activity-name">
          <strong>{tx.name}</strong>
          <span>
            {tx.pending && <b className="text-alert">Pending · </b>}
            {recent ? activityDate(tx.date) : categoryLabel(key)}
            {!!tx.splits.length && " · Split ×" + tx.splits.length}
          </span>
          {(tx.note || tx.tags.length > 0) && (
            <span>{[tx.note, ...tx.tags].filter(Boolean).join(" · ")}</span>
          )}
        </span>
        <strong className={Number(amount) < 0 ? "text-success" : undefined}>
          {signedTransactionAmount(amount, tx.currency).text}
          {partial && (
            <small>
              of {signedTransactionAmount(tx.amount, tx.currency).text}
            </small>
          )}
        </strong>
      </button>
      {open && (
        <Editor tx={tx} close={() => setOpen(false)} trigger={trigger} />
      )}
    </>
  );
}

export function RecentActivity() {
  const { data, isLoading, isError } = useRecentTransactions(5);
  return (
    <section className="panel recent-activity">
      <h2>
        <Link to="/transactions">
          Recent activity <ChevronRight size={17} aria-hidden />
        </Link>
      </h2>
      {data?.transactions.map((tx) => (
        <ActivityRow key={tx.id} tx={tx} recent />
      ))}
      {!data?.transactions.length && (
        <p>
          {isLoading
            ? "Loading…"
            : isError
              ? "Activity unavailable."
              : "No transactions yet."}
        </p>
      )}
    </section>
  );
}
