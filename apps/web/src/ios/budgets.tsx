import { useEffect, useRef, useState, type FormEvent } from "react";
import { budgetProgress } from "@fin/shared";
import { CategoryIcon } from "@/components/category-icon";
import { MonthPicker } from "@/components/month-picker";
import { FormField } from "@/components/ui/form-field";
import { currentMonth, money } from "@/lib/format";
import { BUDGETABLE_CATEGORIES, budgetFormSchema, categoryLabel } from "@/lib/schemas/budget";
import { ledger, workspaceError, type LedgerBudgets, type LocalBudget } from "./ledger";

export function Budgets({ revision }: { revision: object }) {
  const [month, setMonth] = useState(currentMonth);
  const [data, setData] = useState<LedgerBudgets>();
  const [editor, setEditor] = useState<LocalBudget | "new">();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void ledger.budgets({ month }).then(
      (snapshot) => { if (active) { setData(snapshot); setError(""); } },
      (failure: unknown) => { if (active) setError(workspaceError(failure)); },
    );
    return () => { active = false; };
  }, [month, revision]);

  const available = BUDGETABLE_CATEGORIES.filter((category) => !data?.budgets.some((budget) => budget.category === category));
  const spending = new Map(data?.cashFlow.categories.map((row) => [row.category, row.amount]));
  return (
    <section className="ios-section" aria-labelledby="ios-budgets-title">
      <h2 id="ios-budgets-title">Budgets</h2>
      {!editor && (
        <div className="ios-month-picker">
          <MonthPicker month={month} select={(next) => {
            if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(next) || next > currentMonth() || next === month) return;
            setData(undefined);
            setError("");
            setMonth(next);
          }} />
        </div>
      )}
      {error ? <p className="ios-error" role="alert">{error}</p> : !data ? <p role="status">Loading budgets…</p> : editor ? (
        <BudgetEditor editor={editor} available={available} month={month} cancel={() => setEditor(undefined)} save={(snapshot) => {
          setData(snapshot);
          setEditor(undefined);
        }} />
      ) : (
        <>
          <div className="ios-actions">
            <button className="btn" type="button" disabled={!available.length} onClick={() => setEditor("new")}>Set a budget</button>
          </div>
          {!data.budgets.length ? <p>No budgets set yet.</p> : (
            <ul className="ios-list">
              {data.budgets.map((budget) => {
                const progress = budgetProgress(budget.category, budget.monthlyLimit, spending.get(budget.category) ?? "0");
                const title = categoryLabel(budget.category);
                return (
                  <li key={budget.category} className="ios-editable-row">
                    <button className="ios-activity-entry" type="button" onClick={() => setEditor(budget)}>
                      <span className="ios-activity-name"><CategoryIcon category={budget.category} /><strong>{title}</strong></span>
                      <span>{money(progress.spent)} of {money(progress.monthlyLimit)}</span>
                      <progress className="ios-budget-progress" aria-label={title + " budget used"}
                        max={100} value={Math.max(0, Math.min(progress.percentUsed, 100))} />
                      <span>{money(Math.abs(Number(progress.remaining)))} {Number(progress.remaining) < 0 ? "over budget" : "remaining"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function BudgetEditor({ editor, month, available, cancel, save }: {
  editor: LocalBudget | "new";
  month: string;
  available: string[];
  cancel: () => void;
  save: (snapshot: LedgerBudgets) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const inFlight = useRef(false);

  async function perform(action: () => Promise<LedgerBudgets>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      save(await action());
    } catch (failure) {
      setError(workspaceError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const checked = budgetFormSchema.safeParse({
      ...fields,
      category: editor === "new" ? fields.category : editor.category,
    });
    if (!checked.success) {
      setError(checked.error.issues[0].message);
      return;
    }
    void perform(() => ledger.saveBudget({ month, budget: checked.data }));
  }

  return (
    <form className="ios-form" onSubmit={submit} aria-labelledby="ios-budget-editor">
      <h3 id="ios-budget-editor">{editor === "new" ? "Set a budget" : "Edit " + categoryLabel(editor.category)}</h3>
      <fieldset disabled={busy}>
        {editor === "new" && (
          <FormField label="Category">
            <select className="input" name="category" aria-label="Category" required>
              {available.map((category) => <option key={category} value={category}>{categoryLabel(category)}</option>)}
            </select>
          </FormField>
        )}
        <FormField label="Monthly limit (USD)">
          <input className="input" name="monthlyLimit" inputMode="decimal" required
            defaultValue={editor === "new" ? undefined : editor.monthlyLimit} />
        </FormField>
        <div className="ios-actions">
          <button className="primary" type="submit">Save</button>
          <button className="btn" type="button" onClick={cancel}>Cancel</button>
          {editor !== "new" && !confirming && <button className="btn" type="button" onClick={() => setConfirming(true)}>Remove</button>}
        </div>
        {editor !== "new" && confirming && (
          <div className="ios-actions">
            <button className="btn text-danger" type="button" onClick={() => void perform(() => ledger.removeBudget({ month, category: editor.category }))}>Confirm removal</button>
            <button className="btn" type="button" onClick={() => setConfirming(false)}>Keep budget</button>
          </div>
        )}
      </fieldset>
      {error && <p className="ios-error" role="alert">{error}</p>}
    </form>
  );
}
