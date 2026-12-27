import { PhoneCashFlow } from "@/ios/cash-flow";
import { useState } from "react";
import { Link } from "react-router";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { MonthPicker } from "@/components/month-picker";
import { MonthlySummary } from "@/components/cash-flow/summary";
import { CashFlowWidget } from "@/components/dashboard/cash-flow-widget";
import { useMonth } from "@/hooks/use-month";
import { currentDay, currentMonth, money, monthName, shiftMonth } from "@/lib/format";
import { useCashFlow } from "@/lib/queries";
import { MonthlyTools } from "@/components/transactions/monthly-tools";

function endOfMonth(month: string) {
  return month === currentMonth()
    ? currentDay()
    : new Date(Date.parse(shiftMonth(month, 1) + "-01") - 86400000).toISOString().slice(0, 10);
}

function entries(month: string, report: string) {
  return "/transactions?report=" + report + "&start=" + month + "-01&end=" + endOfMonth(month);
}
const compact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});
const series = [
  ["income", "Income", "#20aa8c"],
  ["outflow", "Spending", "#f28b64"],
  ["net", "Net", "#4665c8"],
] as const;

function Trends({ month }: { month: string }) {
  const [count, setCount] = useState(6);
  const start = shiftMonth(month, 1 - count);
  const { data, isPending, isError } = useCashFlow(start + "-01", endOfMonth(month));
  const points = Array.from({ length: count }, (_, i) => {
    const date = shiftMonth(start, i);
    const row = data?.find((p) => p.month === date);
    return row
      ? {
          month: date,
          income: +row.income,
          outflow: +row.outflow,
          net: +row.net,
        }
      : { month: date };
  });
  return (
    <section id="trend" tabIndex={-1} aria-label="Monthly trend" className="panel scroll-m-6 overflow-hidden">
      <div className="row flex-wrap p-4 sm:p-6">
        <h2>Monthly trend</h2>
        <div className="segmented">
          {[3, 6, 12, 24].map((n) => (
            <button key={n} aria-pressed={n === count} onClick={() => setCount(n)}>
              {n}M
            </button>
          ))}
        </div>
      </div>
      {isPending ? (
        <div className="m-5 h-52 animate-pulse rounded-lg bg-bg" />
      ) : !data?.length ? (
        <p className="px-5 pb-6">{isError ? "Trend unavailable" : "No activity in this period."}</p>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-5 px-4 text-[12px] sm:px-6">
            {series.map(([key, title, color]) => (
              <span className="inline-flex items-center gap-1.5" key={key}>
                <span className="dot" style={{ background: color }} />
                {title}
              </span>
            ))}
          </div>
          <div className="mr-4 mb-4 h-56 sm:mx-5 sm:h-64">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart data={points} barGap={3} margin={{ top: 8, right: 4, bottom: 2 }}>
                <CartesianGrid vertical={false} stroke="var(--color-border-subtle)" strokeDasharray="3 4" />
                <XAxis
                  dataKey="month"
                  tickFormatter={(m: string) => monthName(m, true) + (count > 12 ? " ’" + m.slice(2, 4) : "")}
                  tick={{ fontSize: 11, fill: "var(--color-text-secondary)" }}
                  tickMargin={8}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  width={50}
                  tickFormatter={(v: number) => compact.format(v)}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "var(--color-text-secondary)" }}
                />
                <ReferenceLine y={0} stroke="var(--color-control)" />
                <Tooltip
                  labelFormatter={(value) => monthName(String(value))}
                  formatter={(value) => money(Number(value))}
                  cursor={{ fill: "var(--color-surface-hover)" }}
                  contentStyle={{
                    background: "var(--color-surface)",
                    border: "1px solid var(--color-control)",
                    borderRadius: 12,
                  }}
                  itemStyle={{ color: "var(--color-text-primary)" }}
                />
                {series.map(([key, name, color]) =>
                  key === "net" ? (
                    <Line
                      key={key}
                      dataKey={key}
                      name={name}
                      stroke={color}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  ) : (
                    <Bar
                      key={key}
                      dataKey={key}
                      name={name}
                      fill={color}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                  ),
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <details className="group border-t">
            <summary className="row list-none px-5 py-4 font-medium">
              Monthly totals <ChevronDown size={16} className="group-open:rotate-180" />
            </summary>
            <div className="overflow-auto">
              <table className="fin-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Income</th>
                    <th>Spending</th>
                    <th>Net</th>
                  </tr>
                </thead>
                <tbody>
                  {data
                    .slice()
                    .reverse()
                    .map((m) => (
                      <tr key={m.month}>
                        <td>
                          <Link className="text-link" to={"/?month=" + m.month}>
                            {monthName(m.month)}
                          </Link>
                        </td>
                        <td>
                          <Link className="hover:underline" to={entries(m.month, "income")}>
                            {money(m.income)}
                          </Link>
                        </td>
                        <td>
                          <Link className="hover:underline" to={entries(m.month, "expense")}>
                            {money(m.outflow)}
                          </Link>
                        </td>
                        <td className={+m.net < 0 ? "text-danger" : "text-success"}>{money(m.net)}</td>
                      </tr>
                    ))}
                </tbody>
                <tfoot>
                  <tr className="border-t font-semibold">
                    <td>Total</td>
                    {series.map(([key]) => (
                      <td key={key}>
                        {money(
                          data.reduce((sum, row) => sum + Math.round(Number(row[key]) * 10000), 0) / 10000,
                        )}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}

export function CashFlowRoute() {
  const { month, select } = useMonth();
  const tools = (
    <div className="row flex-wrap gap-3">
      <MonthlyTools key={month} month={month} />
      <div className="flex gap-4">
        <Link className="text-link" to="/accounts?history=1">
          Account history <ArrowUpRight size={14} />
        </Link>
        <Link className="text-link" to="/cash-forecast">
          Cash forecast <ArrowUpRight size={14} />
        </Link>
      </div>
    </div>
  );
  if (import.meta.env.MODE === "ios") {
    return <PhoneCashFlow month={month} select={select} trends={<Trends month={month} />} tools={tools} />;
  }
  return (
    <div>
      <header className="heading">
        <h1>Cash flow</h1>
        <MonthPicker month={month} select={select} />
      </header>
      <MonthlySummary month={month} />
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <CashFlowWidget key={month} month={month} report />
        <Trends month={month} />
        {tools}
      </div>
    </div>
  );
}
