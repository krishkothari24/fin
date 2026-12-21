import { Link } from "react-router";
import { ArrowUpRight } from "lucide-react";
import { useCashFlow } from "@/lib/queries";
import { monthName, money, currentMonth, shiftMonth } from "@/lib/format";
export function CashFlowWidget({ month = currentMonth() }: { month?: string }) {
  const { data } = useCashFlow(
    shiftMonth(month, -5) + "-01",
    new Date(Date.parse(shiftMonth(month, 1) + "-01") - 86400000).toISOString().slice(0, 10),
  );
  const max = Math.max(1, ...(data ?? []).flatMap((r) => [Number(r.income), Number(r.outflow)]));
  return (
    <section className="panel h-full p-5">
      <div className="panel-title">
        <h2>Cash flow</h2>
        <Link to={"/cash-flow?month=" + month} className="text-link">
          Details <ArrowUpRight size={14} />
        </Link>
      </div>
      <div className="muted flex items-center gap-2">
        <span className="dot bg-success" />
        Income
        <span className="dot ml-2 bg-accent" />
        Spending
      </div>
      <div className="mt-6 flex h-44 items-end justify-between gap-2">
        {Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5)).map((m) => {
          const row = data?.find((c) => c.month === m);
          return (
            <Link
              key={m}
              title={row ? "Income " + money(row.income) + " · Spending " + money(row.outflow) : "No data"}
              to={"/?month=" + m}
              className="flex h-full flex-1 flex-col justify-end gap-3 rounded-md hover:bg-white/5"
            >
              <div className="flex h-full items-end justify-center gap-1">
                <div
                  className="w-[22%] max-w-6 rounded-t bg-success"
                  style={{ height: (Math.max(0, Number(row?.income ?? 0)) / max) * 100 + "%" }}
                />
                <div
                  className="w-[22%] max-w-6 rounded-t bg-accent"
                  style={{ height: (Math.max(0, Number(row?.outflow ?? 0)) / max) * 100 + "%" }}
                />
              </div>
              <span className="muted text-center">{monthName(m, true)}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
