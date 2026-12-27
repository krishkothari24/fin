import { useId, useState, type PointerEvent } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronRight, X } from "lucide-react";
import { Link, useLocation } from "react-router";
import { useManualAssets, useNetWorth } from "@/lib/queries";
import { currentDay, formatDate, money } from "@/lib/format";

import { chartRanges } from "./chart-ranges";
type Point = { date: string; day: number; value: number; accounts: number };
const day = (date: string) => Date.parse(date) / 86400000;
const shortDate = (date: string) =>
  new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

function History({ points, manual }: { points: Point[]; manual: boolean }) {
  const fill = useId();
  const [cursor, setCursor] = useState<number>();
  const start = points[0];
  const end = points.at(-1)!;
  const selected = cursor === undefined ? undefined : points[cursor];
  const active = selected ?? end;
  const delta = active.value - start.value;
  const up = delta >= 0;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  const values = points.map((p) => p.value);
  const high = Math.max(...values);
  const low = Math.min(...values);
  const x = (p: Point) => (100 * (p.day - start.day)) / (end.day - start.day);
  const y = (p: Point) => (high === low ? 50 : 9 + (82 * (high - p.value)) / (high - low));
  const path = points.map((p, i) => (i ? "L" : "M") + x(p).toFixed(3) + " " + y(p).toFixed(3)).join(" ");
  function locate(e: PointerEvent<HTMLDivElement>) {
    const bounds = e.currentTarget.getBoundingClientRect();
    const target = start.day + ((end.day - start.day) * (e.clientX - bounds.left)) / bounds.width;
    let left = 0,
      right = points.length - 1;
    while (left < right) {
      const middle = Math.floor((left + right) / 2);
      if (points[middle].day < target) left = middle + 1;
      else right = middle;
    }
    setCursor(left && target - points[left - 1].day < points[left].day - target ? left - 1 : left);
  }
  return (
    <>
      <div className="worth-caption">
        {selected ? (
          <>
            <span>
              {formatDate(selected.date)} · <b>{money(selected.value)}</b>
            </span>
            <button onClick={() => setCursor(undefined)} aria-label="Clear selected date">
              <X size={16} />
            </button>
          </>
        ) : (
          <>
            <strong className={up ? "text-success" : "text-danger"}>
              {delta !== 0 && <Arrow size={17} aria-hidden />}
              {delta < 0 ? "−" : delta > 0 ? "+" : ""}
              {money(Math.abs(delta))}
              {start.value > 0 && " (" + ((Math.abs(delta) * 100) / start.value).toFixed(1) + "%)"}
            </strong>
            <span>
              since {shortDate(start.date)}
              {start.date.slice(0, 4) !== currentDay().slice(0, 4) ? ", " + start.date.slice(0, 4) : ""}
            </span>
          </>
        )}
      </div>
      <div
        className="worth-line"
        role="slider"
        tabIndex={0}
        aria-label="Account balance history"
        aria-valuemin={0}
        aria-valuemax={points.length - 1}
        aria-valuenow={selected ? cursor : points.length - 1}
        aria-valuetext={formatDate(active.date) + ", " + money(active.value)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          locate(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) locate(e);
        }}
        onPointerCancel={() => setCursor(undefined)}
        onKeyDown={(e) => {
          const index = cursor ?? points.length - 1;
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") setCursor(Math.max(0, index - 1));
          else if (e.key === "ArrowRight" || e.key === "ArrowUp")
            setCursor(Math.min(points.length - 1, index + 1));
          else if (e.key === "Home") setCursor(0);
          else if (e.key === "End") setCursor(points.length - 1);
          else if (e.key === "Escape") setCursor(undefined);
          else return;
          e.preventDefault();
        }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity=".24" />
              <stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <path d={path + " L100 100 L0 100Z"} fill={"url(#" + fill + ")"} />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.45"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {selected && <span className="worth-guide" style={{ left: x(active) + "%" }} />}
        <span className="worth-dot" style={{ left: x(active) + "%", top: y(active) + "%" }} />
      </div>
      {(manual || start.accounts !== end.accounts || end.date !== currentDay()) && (
        <p className="worth-footnote">
          {manual ? "History excludes manual assets and debts. " : ""}
          {start.accounts !== end.accounts ? "Account coverage changed. " : ""}
          {end.date !== currentDay() ? "Last balance on " + formatDate(end.date) + "." : ""}
        </p>
      )}
    </>
  );
}

export function Worth({
  expanded = false,
  defaultRangeDays = 183,
}: {
  expanded?: boolean;
  defaultRangeDays?: number;
}) {
  const { data, isError } = useNetWorth(true);
  const { data: manual } = useManualAssets();
  const { state } = useLocation();
  const [range, setRange] = useState<number>(expanded ? (state?.range ?? Infinity) : defaultRangeDays);
  const options = [...chartRanges(defaultRangeDays), { days: Infinity, short: "All", label: "All time" }];
  if (!options.some((o) => o.days === range)) {
    options.splice(options.length - 1, 0, {
      days: range,
      short: range + "D",
      label: range + " days",
    });
  }
  const series = (data?.series ?? []).map((s) => ({
    date: s.date,
    day: day(s.date),
    value: Number(s.netWorth),
    accounts: s.accounts,
  }));
  const first = day(currentDay()) - range;
  const points = series.filter((s) => s.day >= first);
  const hasManual = !!(manual?.assets.length || manual?.liabilities.length);
  const amount = data ? money(data.netWorth) : isError ? "Unavailable" : "—";
  return (
    <section className="panel worth-card" aria-label="Net worth">
      <h2>
        {expanded ? (
          "Current net worth"
        ) : (
          <Link to="/net-worth" state={{ range }}>
            Net worth <ChevronRight size={17} />
          </Link>
        )}
      </h2>
      <div className="worth-total" data-long={amount.length > 12}>
        {amount}
      </div>
      {!data ? (
        <div className="worth-loading" />
      ) : points.length > 1 ? (
        <History key={range} points={points} manual={hasManual} />
      ) : (
        <>
          <div className="worth-split">
            <div>
              <span>Assets</span>
              <b>{money(data.assets)}</b>
            </div>
            <div>
              <span>Liabilities</span>
              <b>{money(data.liabilities)}</b>
            </div>
          </div>
          <p className="worth-footnote">
            {series.length > 1
              ? "Choose a longer range to see earlier balances."
              : hasManual && !series.length
                ? "History excludes manual assets and debts."
                : "Your chart will appear after a second day of balances."}
          </p>
        </>
      )}
      {series.length > 1 && (
        <div role="group" aria-label="History range" className="worth-ranges">
          {options.map(({ days, short, label }) => (
            <button
              key={days}
              onClick={() => setRange(days)}
              aria-label={label}
              aria-pressed={range === days}
            >
              {short}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
