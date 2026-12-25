import { CategoryIcon } from "@/components/category-icon";
import { useState } from "react";
import { Link } from "react-router";
import { ArrowUpRight } from "lucide-react";
import { useReview, useSpending } from "@/lib/queries";
import { currentDay, money, monthName } from "@/lib/format";
import { categoryLabel, categoryStyle } from "@/lib/categories";
import { MonthPicker } from "@/components/month-picker";
import { useMonth } from "@/hooks/use-month";

export function SpendingRoute() {
  const { month, select } = useMonth();
  const [days, setDays] = useState(0);
  const { data: r, isError } = useReview(month);
  const through = currentDay();
  const since = new Date(Date.parse(through) - (Math.max(1, days) - 1) * 86400000).toISOString().slice(0, 10);
  const rolling = useSpending(since, through, !!days);
  const cats = days ? (rolling.data ?? []).map((c) => ({ ...c, previous: "0" })) : (r?.categories ?? []);
  const total = days ? cats.reduce((v, c) => v + Number(c.amount), 0) : Number(r?.current.outflow ?? 0);
  const max = Math.max(...cats.map((c) => Number(c.amount)), 1);
  const range = days ? "start=" + since + "&end=" + through : "start=" + r?.start + "&end=" + r?.end;
  const previous = !!r?.hasPrevious && !days;
  return (
    <div>
      <div className="heading">
        <h1>Spending</h1>
        <div className="segmented max-w-full overflow-auto">
          {[0, 7, 30, 90].map((n) => (
            <button key={n} aria-pressed={n === days} onClick={() => setDays(n)}>
              {n ? (
                <>
                  <span className="max-[370px]:hidden">Last </span>
                  {n} days
                </>
              ) : (
                "Monthly"
              )}
            </button>
          ))}
        </div>
      </div>
      {!days && (
        <div className="row mb-5 flex-wrap">
          <MonthPicker month={month} select={select} />
          {previous && (
            <span className="muted">
              vs {monthName(r.prevStart.slice(0, 7), true)} 1–{+r.prevEnd.slice(8)}
            </span>
          )}
        </div>
      )}
      {(days ? rolling.isError : isError) ? (
        <p role="alert">Couldn’t load spending. Please try again.</p>
      ) : (
        <div className={days ? "" : "grid items-start gap-4 xl:grid-cols-[1.3fr_1fr]"}>
          <section className="panel p-5 sm:p-6">
            <h2>Net spending</h2>
            <div className="mt-1 text-3xl font-semibold tracking-tight">{money(total)}</div>
            <div className="mt-5 divide-y">
              {cats.map((c) => {
                const delta = Number(c.amount) - Number(c.previous);
                return (
                  <Link
                    key={c.category}
                    to={
                      "/transactions?report=expense&category=" + encodeURIComponent(c.category) + "&" + range
                    }
                    className="block py-3.5 hover:text-accent"
                  >
                    <div className="row mb-2 flex-wrap gap-1">
                      <span className="inline-flex items-center gap-2 font-medium">
                        <CategoryIcon category={c.category} size={26} />
                        {categoryLabel(c.category)}
                      </span>
                      <div className="ml-auto flex items-center gap-3">
                        {previous && delta !== 0 && (
                          <span
                            className={
                              "text-xs " +
                              (delta > 0 ? "text-danger" : delta < 0 ? "text-success" : "text-text-muted")
                            }
                          >
                            {delta > 0 ? "+" : ""}
                            {money(delta)}
                          </span>
                        )}
                        <span className="min-w-20 text-right font-medium">{money(c.amount)}</span>
                      </div>
                    </div>
                    <div className="h-1.5 rounded bg-track">
                      <div
                        className="h-full rounded"
                        style={{
                          background: categoryStyle(c.category).color,
                          width: (Math.max(0, Number(c.amount)) / max) * 100 + "%",
                        }}
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
            {!cats.length && <p className="muted">No posted spending in this period.</p>}
          </section>
          {!days && (
            <div className="grid gap-4">
              <section className="panel p-5">
                <div className="panel-title">
                  <h2>Top merchants</h2>
                  <Link className="text-link" to={"/transactions?report=expense&" + range}>
                    All spending <ArrowUpRight size={14} />
                  </Link>
                </div>
                {!r?.merchants.length && <p className="muted">No merchants yet.</p>}
                <div className="divide-y">
                  {r?.merchants.map((m) => (
                    <Link
                      key={m.name}
                      className="row py-3 hover:text-accent"
                      to={"/transactions?report=expense&merchant=" + encodeURIComponent(m.name) + "&" + range}
                    >
                      <span className="truncate font-medium">{m.name}</span>
                      {money(m.amount)}
                    </Link>
                  ))}
                </div>
              </section>
              {r && (r.excludedTransfers > 0 || r.excludedCurrency > 0) && (
                <details className="panel p-5">
                  <summary className="cursor-pointer font-medium">Excluded activity</summary>
                  {r.excludedTransfers > 0 && (
                    <Link
                      to={"/transactions?report=transfer&" + range}
                      className="row mt-3 hover:text-accent"
                    >
                      <span>Transfers and card payments</span>
                      {r.excludedTransfers}
                    </Link>
                  )}
                  {r.excludedCurrency > 0 && (
                    <Link
                      to={"/transactions?report=currency&" + range}
                      className="row mt-3 hover:text-accent"
                    >
                      <span>Other or unknown currencies</span>
                      {r.excludedCurrency}
                    </Link>
                  )}
                </details>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
