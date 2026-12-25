import { Link } from "react-router";
import { useAccounts } from "@/lib/queries";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PLAID_PRIMARY_CATEGORIES } from "@fin/shared";
import type { TransactionDto } from "@fin/shared";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { Modal, ModalActions, ModalCancelButton } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { splitFormSchema } from "@/lib/schemas/split";
import { categoryLabel } from "@/lib/schemas/budget";

function invalidateTransactionQueries(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["alerts"] });
  queryClient.invalidateQueries({ queryKey: ["transactions"] });
  for (const key of ["spending", "cash-flow", "review", "budgets", "recurring"])
    queryClient.invalidateQueries({ queryKey: [key] });
}

/** Inline edit panel rendered below a transaction row: note, tags, category override, split entry point. */
export function TransactionRowDetail({ tx, onClose }: { tx: TransactionDto; onClose: () => void }) {
  const [note, setNote] = useState(tx.note ?? "");
  const [tagInput, setTagInput] = useState("");
  const [tags, setTags] = useState<string[]>(tx.tags);
  const [categoryOverride, setCategoryOverride] = useState(tx.categoryOverride ?? "");
  const [useMerchantRule, setUseMerchantRule] = useState(false);
  const [splitDialogOpen, setSplitDialogOpen] = useState(false);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const { data: accounts } = useAccounts();
  const invalidSplits =
    tx.splits.length > 0 &&
    tx.splits.reduce((sum, line) => sum + Math.round(Number(line.amount) * 10000), 0) !==
      Math.round(Number(tx.amount) * 10000);
  const imported = accounts?.find((a) => a.id === tx.accountId)?.source === "import";
  const remove = useMutation({
    mutationFn: () => api.delete("/imports/" + tx.accountId + "/transactions/" + tx.id),
    onSuccess: () => {
      onClose();
      queryClient.invalidateQueries();
      showToast("Entry removed.");
    },
  });
  const saveMutation = useMutation({
    mutationFn: () =>
      api.patch(`/transactions/${tx.id}`, {
        note: note || null,
        ...(useMerchantRule || categoryOverride !== (tx.categoryOverride ?? "")
          ? { categoryOverride: categoryOverride || null, useMerchantRule }
          : {}),
        tags,
      }),
    onSuccess: () => {
      showToast(useMerchantRule ? "Merchant rule saved." : "Saved.");
      if (useMerchantRule) queryClient.invalidateQueries({ queryKey: ["merchant-rules"] });
      invalidateTransactionQueries(queryClient);
      onClose();
    },
  });

  function addTag() {
    const value = tagInput.trim();
    if (value && !tags.includes(value)) setTags([...tags, value]);
    setTagInput("");
  }

  return (
    <div className="bg-bg px-5 pb-5 pt-2">
      <div className="mb-3 flex flex-wrap gap-x-2 text-[13px]">
        <span>{accounts?.find((a) => a.id === tx.accountId)?.name}</span>
        {tx.purchaseTime && <span>· {tx.purchaseTime}</span>}
      </div>
      <div className="row mb-3">
        <Link
          className="text-link"
          to="/ask"
          state={{
            question:
              'Tell me about "' +
              (tx.merchantName ?? tx.name) +
              '" on ' +
              (tx.authorizedDate ?? tx.date) +
              (tx.purchaseTime ? " at " + tx.purchaseTime : ""),
          }}
        >
          Ask about this purchase →
        </Link>
        {imported && (
          <button
            className="text-danger"
            onClick={() => {
              if (
                window.confirm("Remove this transaction and its edits? Your account balance stays unchanged.")
              )
                remove.mutate();
            }}
          >
            Remove entry
          </button>
        )}
      </div>
      {tx.authorizedDate && tx.authorizedDate !== tx.date && (
        <p className="muted mb-3">
          Authorized {tx.authorizedDate}
           · {tx.pending ? "Pending" : "Posted " + tx.date}
        </p>
      )}
      {invalidSplits && (
        <p className="mb-3 text-alert">
          The amount has changed. Reports count the full transaction until you fix or clear the split.
        </p>
      )}
      {(remove.error || saveMutation.error) && (
        <p className="text-danger">{remove.error?.message ?? saveMutation.error?.message}</p>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Note">
          <textarea
            className="input min-h-[60px] resize-none"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a note…"
          />
        </FormField>

        <FormField label="Category">
          <select
            className="input"
            value={categoryOverride}
            onChange={(e) => {
              setCategoryOverride(e.target.value);
              setUseMerchantRule(false);
            }}
          >
            <option value="">
              Automatic
              {tx.ruleCategory
                ? " · " + categoryLabel(tx.ruleCategory) + " rule"
                : !tx.categoryOverride
                  ? " · " + categoryLabel(tx.category.primary ?? "Uncategorized")
                  : ""}
            </option>
            {tx.category.primary && !PLAID_PRIMARY_CATEGORIES.some((c) => c === tx.category.primary) && (
              <option value={tx.category.primary}>{categoryLabel(tx.category.primary)}</option>
            )}
            {PLAID_PRIMARY_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </FormField>
      </div>

      {categoryOverride && PLAID_PRIMARY_CATEGORIES.some((c) => c === categoryOverride) && (
        <div className="mt-4 rounded-lg border bg-bg/40 p-3 text-[13px]">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={useMerchantRule}
              onChange={(e) => setUseMerchantRule(e.target.checked)}
            />
            <span className="min-w-0 break-words">
              Apply to past and future entries for “{tx.merchantName ?? tx.name}” on{" "}
              {accounts?.find((a) => a.id === tx.accountId)?.name ?? "this account"}
            </span>
          </label>
          <p className="muted mt-1 ml-5">
            Matches the exact merchant name. Other manual edits and split categories stay in place. Manage
            rules in Transactions.
          </p>
        </div>
      )}
      <div className="mt-4">
        <span className="text-[13px] font-medium text-text-secondary">Tags</span>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {tags.map((t) => (
            <span
              key={t}
              className="flex items-center gap-1 rounded-full bg-track px-2.5 py-1 text-[11.5px] font-medium text-text-secondary-strong"
            >
              {t}
              <button
                type="button"
                onClick={() => setTags(tags.filter((x) => x !== t))}
                className="text-text-faint hover:text-danger"
              >
                ✕
              </button>
            </span>
          ))}
          <input
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                addTag();
              }
            }}
            onBlur={addTag}
            placeholder="Add a tag, Enter to confirm"
            className="input w-[180px] py-1.5"
          />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
        <button
          type="button"
          onClick={() => setSplitDialogOpen(true)}
          className="text-[12.5px] font-semibold text-accent hover:text-accent-hover"
        >
          {tx.splits.length > 0 ? `Edit split (${tx.splits.length} lines) →` : "Split transaction →"}
        </button>
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3.5 py-2 text-[12.5px] font-semibold text-text-secondary hover:text-text-primary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
            className="rounded-lg bg-accent px-3.5 py-2 text-[12.5px] font-semibold text-bg hover:bg-accent-hover disabled:opacity-60"
          >
            {saveMutation.isPending ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      {splitDialogOpen && <SplitDialog tx={tx} onClose={() => setSplitDialogOpen(false)} />}
    </div>
  );
}

function SplitDialog({ tx, onClose }: { tx: TransactionDto; onClose: () => void }) {
  const [lines, setLines] = useState(
    tx.splits.length > 0
      ? tx.splits.map((s) => ({ amount: s.amount, category: s.category ?? "", note: s.note ?? "" }))
      : [
          { amount: "", category: "", note: "" },
          { amount: "", category: "", note: "" },
        ],
  );
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const currency = tx.currency;

  const remaining = Number(
    (Number(tx.amount) - lines.reduce((s, l) => s + (Number(l.amount) || 0), 0)).toFixed(4),
  );

  const setSplitsMutation = useMutation({
    mutationFn: () =>
      api.put(`/transactions/${tx.id}/splits`, {
        splits: lines.map((l) => ({
          amount: l.amount,
          category: l.category || undefined,
          note: l.note || undefined,
        })),
      }),
    onSuccess: () => {
      showToast("Split saved.");
      invalidateTransactionQueries(queryClient);
      onClose();
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "Couldn't save the split."),
  });

  const clearSplitsMutation = useMutation({
    mutationFn: () => api.delete(`/transactions/${tx.id}/splits`),
    onSuccess: () => {
      showToast("Split cleared.");
      invalidateTransactionQueries(queryClient);
      onClose();
    },
  });

  function updateLine(i: number, patch: Partial<(typeof lines)[number]>) {
    setLines(lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const result = splitFormSchema.safeParse({ splits: lines });
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? "Invalid split.");
      return;
    }
    if (remaining !== 0) {
      setError(
        `Amounts must sum to ${formatMoney(tx.amount, currency)} (${remaining > 0 ? "under" : "over"} by ${formatMoney(Math.abs(remaining), currency)}).`,
      );
      return;
    }
    setError(null);
    setSplitsMutation.mutate();
  }

  return (
    <Modal
      open
      onOpenChange={(next) => !next && onClose()}
      title="Split transaction"
      description={`${tx.name} — ${formatMoney(tx.amount, currency)} total`}
    >
      <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
        {lines.map((line, i) => (
          <div key={i} className="flex items-start gap-2">
            <input
              className="input w-[100px]"
              inputMode="decimal"
              placeholder="0.00"
              value={line.amount}
              onChange={(e) => updateLine(i, { amount: e.target.value })}
            />
            <select
              className="input flex-1"
              value={line.category}
              onChange={(e) => updateLine(i, { category: e.target.value })}
            >
              <option value="">
                Automatic
                {tx.ruleCategory
                  ? " · " + categoryLabel(tx.ruleCategory) + " rule"
                  : !tx.categoryOverride
                    ? " · " + categoryLabel(tx.category.primary ?? "Uncategorized")
                    : ""}
              </option>
              {tx.category.primary && !PLAID_PRIMARY_CATEGORIES.some((c) => c === tx.category.primary) && (
                <option value={tx.category.primary}>{categoryLabel(tx.category.primary)}</option>
              )}
              {PLAID_PRIMARY_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {categoryLabel(c)}
                </option>
              ))}
            </select>
            {lines.length > 2 && (
              <button
                type="button"
                onClick={() => setLines(lines.filter((_, idx) => idx !== i))}
                className="mt-2.5 text-text-faint hover:text-danger"
                aria-label="Remove line"
              >
                ✕
              </button>
            )}
          </div>
        ))}

        <button
          type="button"
          onClick={() => setLines([...lines, { amount: "", category: "", note: "" }])}
          className="self-start text-[12.5px] font-semibold text-accent hover:text-accent-hover"
        >
          + Add line
        </button>

        <div className={`text-[12.5px] font-medium ${remaining === 0 ? "text-success" : "text-text-muted"}`}>
          {remaining === 0
            ? "Fully allocated ✓"
            : `${formatMoney(Math.abs(remaining), currency)} ${remaining > 0 ? "left to allocate" : "over"}`}
        </div>

        {error && <p className="text-[12px] font-medium text-danger">{error}</p>}

        <ModalActions>
          {tx.splits.length > 0 && (
            <button
              type="button"
              disabled={clearSplitsMutation.isPending}
              onClick={() => clearSplitsMutation.mutate()}
              className="mr-auto text-[12.5px] font-semibold text-danger hover:text-danger/80 disabled:opacity-60"
            >
              {clearSplitsMutation.isPending ? "Clearing…" : "Clear split"}
            </button>
          )}
          <ModalCancelButton>Cancel</ModalCancelButton>
          <button
            type="submit"
            disabled={setSplitsMutation.isPending || remaining !== 0}
            className="rounded-lg bg-accent px-4 py-2.5 text-[13px] font-semibold text-bg hover:bg-accent-hover disabled:opacity-60"
          >
            {setSplitsMutation.isPending ? "Saving…" : "Save split"}
          </button>
        </ModalActions>
      </form>
    </Modal>
  );
}
