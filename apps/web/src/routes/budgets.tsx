import { Pencil, Trash2, Plus } from "lucide-react";
import { CategoryIcon } from "@/components/category-icon";
import { Link } from "react-router";
import { MonthPicker } from "@/components/month-picker";
import { useMonth } from "@/hooks/use-month";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BudgetDto } from "@fin/shared";
import { useBudgets } from "@/lib/queries";
import { api } from "@/lib/api";
import { formatMoney, currentDay, shiftMonth } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { Modal, ModalActions, ModalCancelButton } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { budgetFormSchema, categoryLabel, BUDGETABLE_CATEGORIES } from "@/lib/schemas/budget";

export function BudgetsRoute() {
  const { month, select } = useMonth();
  const { data, isLoading } = useBudgets(month);
  const [dialogCategory, setDialogCategory] = useState<string | null | undefined>(undefined);
  const [confirmingCategory, setConfirmingCategory] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const budgets = data?.budgets ?? [];
  const end = [
    currentDay(),
    new Date(Date.parse(shiftMonth(month, 1) + "-01") - 86400000).toISOString().slice(0, 10),
  ].sort()[0];
  const budgetedCategories = new Set(budgets.map((b) => b.category));
  const availableCategories = BUDGETABLE_CATEGORIES.filter((c) => !budgetedCategories.has(c));

  const deleteMutation = useMutation({
    mutationFn: (category: string) => api.delete<void>(`/budgets/${category}`),
    onSuccess: () => {
      showToast("Budget removed.");
      setConfirmingCategory(null);
      queryClient.invalidateQueries({ queryKey: ["budgets"] });
      queryClient.invalidateQueries({ queryKey: ["alerts"] });
      queryClient.invalidateQueries({ queryKey: ["review"] });
    },
  });

  return (
    <div className="animate-[fadeIn_0.25s_ease]">
      <header className="heading">
        <h1>Budgets</h1>
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker month={month} select={select} />
          <button
            type="button"
            disabled={availableCategories.length === 0}
            onClick={() => setDialogCategory(null)}
            className="primary"
          >
            <Plus size={16} /> Set a budget
          </button>
        </div>
      </header>
      {isLoading || !data ? (
        <div className="h-[300px] animate-pulse rounded-[14px] bg-surface" />
      ) : budgets.length === 0 ? (
        <div className="rounded-[14px] border border-border-subtle bg-surface px-6 py-14 text-center">
          <p className="text-[13px] text-text-faint">No budgets set yet.</p>
        </div>
      ) : (
        <div className="panel px-4 py-5 sm:px-6">
          <div className="divide-y [&>*+*]:pt-4 [&>*:not(:last-child)]:pb-4">
            {budgets.map((b) => (
              <BudgetRow
                key={b.category}
                budget={b}
                report={
                  "/transactions?report=expense&category=" +
                  encodeURIComponent(b.category) +
                  "&start=" +
                  month +
                  "-01&end=" +
                  end
                }
                confirming={confirmingCategory === b.category}
                deleting={deleteMutation.isPending && deleteMutation.variables === b.category}
                onEdit={() => setDialogCategory(b.category)}
                onConfirmDelete={() => setConfirmingCategory(b.category)}
                onCancelDelete={() => setConfirmingCategory(null)}
                onDelete={() => deleteMutation.mutate(b.category)}
              />
            ))}
          </div>
        </div>
      )}

      {dialogCategory !== undefined && (
        <BudgetDialog
          key={dialogCategory ?? "new"}
          existingCategory={dialogCategory}
          currentLimit={budgets.find((b) => b.category === dialogCategory)?.monthlyLimit}
          availableCategories={availableCategories}
          onClose={() => setDialogCategory(undefined)}
        />
      )}
    </div>
  );
}

function BudgetRow({
  budget,
  report,
  confirming,
  deleting,
  onEdit,
  onConfirmDelete,
  onCancelDelete,
  onDelete,
}: {
  budget: BudgetDto;
  report: string;
  confirming: boolean;
  deleting: boolean;
  onEdit: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
}) {
  const pct = Math.max(0, Math.min(Math.round(budget.percentUsed), 100));
  const over = budget.percentUsed > 100;
  const barColor = over ? "bg-danger" : budget.percentUsed >= 80 ? "bg-alert" : "bg-accent";

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <Link className="inline-flex items-center gap-2.5 font-medium hover:text-accent" to={report}>
          <CategoryIcon category={budget.category} /> {categoryLabel(budget.category)}
        </Link>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="icon-btn"
            onClick={onEdit}
            title="Edit budget"
            aria-label={"Edit " + categoryLabel(budget.category) + " budget"}
          >
            <Pencil size={15} />
          </button>
          <button
            type="button"
            className="icon-btn hover:text-danger"
            onClick={onConfirmDelete}
            title="Delete budget"
            aria-label={"Delete " + categoryLabel(budget.category) + " budget"}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-track">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="row mt-2 flex-wrap gap-1 text-[13px]">
        <span>
          <b className="font-semibold">{formatMoney(budget.spent, budget.currency)}</b> /{" "}
          {formatMoney(budget.monthlyLimit, budget.currency)}
        </span>
        <span className={over ? "text-danger" : "text-text-secondary"}>
          {formatMoney(Math.abs(Number(budget.remaining)), budget.currency)} {over ? "over limit" : "left"}
        </span>
      </div>
      {confirming && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[9px] border border-danger/20 bg-danger/[0.08] px-3.5 py-2.5">
          <div className="text-[12.5px] text-danger">Remove this budget?</div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={onCancelDelete}
              className="rounded-[7px] bg-track px-3 py-1.5 text-[12px] font-semibold text-text-secondary-strong"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={onDelete}
              className="rounded-[7px] bg-danger/90 px-3 py-1.5 text-[12px] font-semibold text-bg disabled:opacity-60"
            >
              {deleting ? "Removing…" : "Remove"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function BudgetDialog({
  existingCategory,
  currentLimit,
  availableCategories,
  onClose,
}: {
  existingCategory: string | null;
  currentLimit?: string;
  availableCategories: readonly string[];
  onClose: () => void;
}) {
  const isEdit = !!existingCategory;
  const [category, setCategory] = useState(existingCategory ?? availableCategories[0] ?? "");
  const [monthlyLimit, setMonthlyLimit] = useState(currentLimit ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const saveMutation = useMutation({
    mutationFn: (values: { category: string; monthlyLimit: string }) =>
      api.put(`/budgets/${values.category}`, { monthlyLimit: values.monthlyLimit }),
    onSuccess: () => {
      showToast(isEdit ? "Budget updated." : "Budget set.");
      queryClient.invalidateQueries({ queryKey: ["budgets"] });
      queryClient.invalidateQueries({ queryKey: ["alerts"] });
      queryClient.invalidateQueries({ queryKey: ["review"] });
      onClose();
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const result = budgetFormSchema.safeParse({ category, monthlyLimit });
    if (!result.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of result.error.issues) fieldErrors[String(issue.path[0])] = issue.message;
      setErrors(fieldErrors);
      return;
    }
    setErrors({});
    saveMutation.mutate(result.data);
  }

  return (
    <Modal
      open
      onOpenChange={(next) => !next && onClose()}
      title={isEdit ? "Edit budget" : "Set a budget"}
      description="Changing a limit updates every month, including earlier months."
    >
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <FormField label="Category" error={errors.category}>
          <select
            className="input"
            value={category}
            disabled={isEdit}
            onChange={(e) => setCategory(e.target.value)}
          >
            {(isEdit ? [existingCategory!] : availableCategories).map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="Monthly limit" error={errors.monthlyLimit}>
          <input
            className="input"
            inputMode="decimal"
            value={monthlyLimit}
            onChange={(e) => setMonthlyLimit(e.target.value)}
            placeholder="0.00"
          />
        </FormField>

        {saveMutation.error && (
          <p role="alert" className="text-danger">
            {saveMutation.error.message}
          </p>
        )}
        <ModalActions>
          <ModalCancelButton>Cancel</ModalCancelButton>
          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="rounded-lg bg-accent px-4 py-2.5 text-[13px] font-semibold text-bg hover:bg-accent-hover disabled:opacity-60"
          >
            {saveMutation.isPending ? "Saving…" : isEdit ? "Save changes" : "Set budget"}
          </button>
        </ModalActions>
      </form>
    </Modal>
  );
}
