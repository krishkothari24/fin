import { useState } from "react";
import { Link } from "react-router";
import { ArrowUpRight } from "lucide-react";
import { useReview, useSpending } from "@/lib/queries";
import { currentDay, money, monthName } from "@/lib/format";
import { categoryLabel } from "@/lib/schemas/budget";
import { MonthPicker } from "@/components/month-picker";
import { useMonth } from "@/hooks/use-month";
import { palette } from "@/lib/palette";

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
              Compared with {monthName(r.prevStart.slice(0, 7), true)} 1–{+r.prevEnd.slice(8)}
            </span>
          )}
        </div>
      )}
      {(days ? rolling.isError : isError) ? (
        <p role="alert">Couldn’t load spending. Please try again.</p>
      ) : (
        <div className={days ? "" : "grid items-start gap-4 xl:grid-cols-[1.3fr_1fr]"}>
          <section className="panel p-5 sm:p-6">
            <div className="muted">Net spending after refunds</div>
            <div className="mt-1 text-3xl font-semibold tracking-tight">{money(total)}</div>
            <div className="mt-5 divide-y">
              {cats.map((c, i) => {
                const delta = Number(c.amount) - Number(c.previous);
                return (
                  <Link
                    key={c.category}
                    to={
                      "/transactions?report=expense&category=" + encodeURIComponent(c.category) + "&" + range
                    }
                    className="block py-3.5 hover:text-accent"
                  >
                    <div className="row mb-2">
                      <span className="font-medium">{categoryLabel(c.category)}</span>
                      <div className="flex items-center gap-4">
                        {previous && (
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
                    <div className="h-1.5 rounded bg-white/5">
                      <div
                        className="h-full rounded"
                        style={{
                          background: palette[i % palette.length],
                          width: (Math.max(0, Number(c.amount)) / max) * 100 + "%",
                        }}
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
            {!cats.length && <p className="muted">No posted spending in this period.</p>}
            <p className="muted mt-3">
              Posted USD expenses include splits and category edits. Marked transfers and credit card payments
              are excluded.
            </p>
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
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{m.name}</span>
                        <span className="muted">
                          {m.count} transaction{m.count === 1 ? "" : "s"}
                        </span>
                      </span>
                      {money(m.amount)}
                    </Link>
                  ))}
                </div>
              </section>
              <section className="panel p-5">
                <h2>Excluded activity</h2>
                <div className="row mt-3">
                  <span>Marked transfers and payments</span>
                  {r?.excludedTransfers}
                </div>
                <div className="row mt-2">
                  <span>Other or unknown currencies</span>
                  {r?.excludedCurrency}
                </div>
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
