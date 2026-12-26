import { useEffect, useState } from "react";
import { MonthPicker } from "@/components/month-picker";
import { CategoryIcon } from "@/components/category-icon";
import { categoryLabel } from "@/lib/categories";
import { currentMonth, money } from "@/lib/format";
import { ledger, workspaceError } from "./ledger";

export function CashFlow({ revision }: { revision: object }) {
  const [month, setMonth] = useState(currentMonth);
  const [result, setResult] = useState<Awaited<ReturnType<typeof ledger.cashFlow>>>();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void ledger.cashFlow({ month }).then(
      (next) => {
        if (!active) return;
        setResult(next);
        setError("");
      },
      (failure: unknown) => { if (active) setError(workspaceError(failure)); },
    );
    return () => { active = false; };
  }, [month, revision]);

  return (
    <section className="ios-section" aria-labelledby="ios-cash-flow">
      <h2 id="ios-cash-flow">Cash flow</h2>
      <div className="ios-month-picker">
        <MonthPicker month={month} select={(next) => {
          if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(next) || next > currentMonth() || next === month) return;
          setError("");
          setResult(undefined);
          setMonth(next);
        }} />
      </div>
      {error ? <p className="ios-error" role="alert">{error}</p> : result?.month === month ? (
        <>
          <dl className="ios-list ios-cash-totals">
            <div><dt>Income</dt><dd>{money(result.income)}</dd></div>
            <div><dt>Spending</dt><dd>{money(result.outflow)}</dd></div>
            <div><dt>Net cash flow</dt><dd>{money(result.net)}</dd></div>
          </dl>
          <h2 className="ios-section">Spending by category</h2>
          {result.categories.length ? (
            <ul className="ios-list">
              {result.categories.map(({ category, amount }) => (
                <li key={category}>
                  <span className="ios-activity-name"><CategoryIcon category={category} />{categoryLabel(category)}</span>
                  <strong>{money(amount)}</strong>
                </li>
              ))}
            </ul>
          ) : <p>No posted expenses this month.</p>}
        </>
      ) : <p role="status">Loading cash flow…</p>}
    </section>
  );
}
