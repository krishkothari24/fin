import { useState } from "react";
import { Link } from "react-router";
import { AreaChart, Area, CartesianGrid, ResponsiveContainer, XAxis, YAxis, Tooltip } from "recharts";
import { ArrowUpRight, ArrowDownRight, ChevronRight } from "lucide-react";
import { useNetWorth } from "@/lib/queries";
import { money, formatDate, currentDay } from "@/lib/format";

export function NetWorthWidget({ expanded = false }: { expanded?: boolean } = {}) {
  const [range, setRange] = useState(expanded ? "All" : "6M");
  const { data, isError } = useNetWorth(true);
  const days = ({ "1M": 30, "3M": 91, "6M": 183, "1Y": 365 } as Record<string, number>)[range];
  const start = Date.parse(currentDay()) - (days || 0) * 86400000;
  const points = (data?.series ?? [])
    .filter((s) => !days || Date.parse(s.date) >= start)
    .map((s) => ({ day: Date.parse(s.date), amount: Number(s.netWorth) }));
  const delta = points.length > 1 ? points.at(-1)!.amount - points[0].amount : null;
  const up = Number(delta) >= 0;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  return (
    <section className="panel flex h-full flex-col px-4 py-5 sm:px-6">
      <div className="row flex-wrap">
        {expanded ? (
          <span className="text-text-secondary-strong">Current net worth · USD</span>
        ) : (
          <Link
            to="/net-worth"
            className="flex items-center gap-1 font-medium text-text-secondary-strong hover:text-white"
          >
            Net worth
            <ChevronRight size={14} />
          </Link>
        )}
        <div className="segmented">
          {["1M", "3M", "6M", "1Y", "All"].map((r) => (
            <button aria-pressed={r === range} onClick={() => setRange(r)} key={r}>
              {r}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1 text-[clamp(28px,3vw,38px)] font-semibold tracking-[-.045em]">
        {data ? money(data.netWorth) : isError ? "Unavailable" : "—"}
      </div>
      {delta !== null && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span
            className={up ? "inline-flex items-center text-success" : "inline-flex items-center text-danger"}
          >
            <Arrow size={16} />
            {money(Math.abs(delta))}
            {points[0].amount > 0
              ? " (" + ((100 * Math.abs(delta)) / points[0].amount).toFixed(1) + "%)"
              : ""}
          </span>
          <span className="text-text-muted">
            in account balances since {formatDate(new Date(points[0].day).toISOString().slice(0, 10))}
          </span>
        </div>
      )}
      <div className="mt-5 min-h-[185px] flex-1">
        {points.length < 2 ? (
          <div className="grid min-h-44 place-items-center text-text-muted">
            History appears after two balance snapshots. You can import past balances from a CSV file.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minHeight={185}>
            <AreaChart data={points} margin={{ top: 8, bottom: 0, right: 8, left: 0 }}>
              <defs>
                <linearGradient id="balanceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#5483ff" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="#5483ff" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="#ffffff10" strokeDasharray="3 4" />
              <XAxis
                dataKey="day"
                type="number"
                domain={["dataMin", "dataMax"]}
                ticks={points.filter((_, i) => i % Math.ceil(points.length / 6) === 0).map((p) => p.day)}
                axisLine={false}
                tickLine={false}
                tickMargin={10}
                tick={{ fontSize: 11, fill: "#949eb2" }}
                tickFormatter={(v) =>
                  new Date(v).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })
                }
              />
              <YAxis
                width={50}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "#949eb2" }}
                domain={["auto", "auto"]}
                tickFormatter={(v) =>
                  "$" + (Math.abs(v) >= 1000 ? (v / 1000).toFixed(1).replace(/\.0$/, "") + "k" : v)
                }
              />
              <Tooltip
                labelFormatter={(v) => formatDate(new Date(Number(v)).toISOString().slice(0, 10))}
                formatter={(v) => [money(Number(v)), "Accounts"]}
                contentStyle={{ background: "#141923", border: "1px solid #323a4c", borderRadius: 10 }}
              />
              <Area
                type="monotone"
                dataKey="amount"
                stroke="#6897ff"
                fill="url(#balanceFill)"
                strokeWidth={2.4}
                isAnimationActive={false}
                activeDot={{ r: 4 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
