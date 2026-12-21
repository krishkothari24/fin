import { Link } from "react-router";
import { ArrowUpRight } from "lucide-react";
import { currentMonth, money, monthName } from "@/lib/format";
import { categoryLabel } from "@/lib/schemas/budget";
import { useReview } from "@/lib/queries";

import { palette } from "@/lib/palette";
export function SpendingWidget({ month = currentMonth() }: { month?: string }) {
  const { data } = useReview(month);
  const cats = data?.categories.filter((c) => Number(c.amount) !== 0) ?? [];
  const total = cats.reduce((s, c) => s + Math.max(0, Number(c.amount)), 0);
  return (
    <section className="panel h-full p-5">
      <div className="panel-title">
        <h2>Spending by category</h2>
        <Link className="text-link" to={"/spending?month=" + month}>
          Details <ArrowUpRight size={14} />
        </Link>
      </div>
      <p className="muted">
        {monthName(month)} · {money(data?.current.outflow ?? 0)} net spending
      </p>
      {cats.length > 0 ? (
        <>
          <div className="my-5 flex h-3 gap-0.5 overflow-hidden rounded-md">
            {cats.map((c, i) => (
              <div
                title={categoryLabel(c.category)}
                key={c.category}
                style={{
                  background: palette[i % palette.length],
                  width: (total ? (Math.max(0, Number(c.amount)) / total) * 100 : 0) + "%",
                }}
              />
            ))}
          </div>
          {cats.slice(0, 7).map((c, i) => (
            <Link
              className="row py-2 text-text-secondary-strong hover:text-accent"
              key={c.category}
              to={
                "/transactions?report=expense&category=" +
                encodeURIComponent(c.category) +
                "&start=" +
                data!.start +
                "&end=" +
                data!.end
              }
            >
              <span className="inline-flex items-center gap-2.5">
                <span className="dot" style={{ background: palette[i % palette.length] }} />
                {categoryLabel(c.category)}
              </span>
              <span className="font-medium">{money(c.amount)}</span>
            </Link>
          ))}
        </>
      ) : (
        <p className="muted mt-3">No posted spending.</p>
      )}
    </section>
  );
}
