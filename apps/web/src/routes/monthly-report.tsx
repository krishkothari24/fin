import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ArrowUpRight, Printer } from "lucide-react";
import type { MonthlyReport } from "@fin/shared";
import { MonthPicker } from "@/components/month-picker";
import { useAuth } from "@/hooks/use-auth";
import { useMonth } from "@/hooks/use-month";
import { api } from "@/lib/api";
import { currentDay, formatDate, money, monthName, shiftMonth } from "@/lib/format";
import { categoryLabel } from "@/lib/schemas/budget";

const display = (n: string | null) => (n === null ? "—" : money(n));
const signed = (n: string | number | null) => (n === null ? "—" : (Number(n) > 0 ? "+" : "") + money(n));
const rate = (n: number | null) => (n === null ? "—" : n + "%");
const tone = (n: string | number | null) =>
  Number(n) < 0 ? "text-danger" : Number(n) > 0 ? "text-success" : "text-text-secondary";
const dates = (r: MonthlyReport) => new URLSearchParams({ start: r.start, end: r.end }).toString();
const monthOf = (r: MonthlyReport) => r.start.slice(0, 7);
const ledger = (r: MonthlyReport) => "/transactions?" + dates(r);
const spending = (r: MonthlyReport) => ledger(r) + "&report=expense";
const returns = (r: MonthlyReport) => "/investments?tab=returns&" + dates(r);

function Snapshot({ report: r }: { report: MonthlyReport }) {
  const flow = r.current,
    prior = r.previous,
    hasBoth = r.hasData && r.hasPrevious;
  const metrics = [
    { title: "Income", value: flow.income, previous: prior.income, href: ledger(r) + "&report=income" },
    { title: "Spending", value: flow.outflow, previous: prior.outflow, href: spending(r) },
    { title: "Net cash flow", value: flow.net, previous: prior.net, href: "/cash-flow?month=" + monthOf(r) },
  ];
  const biggest = hasBoth
    ? [...r.categories].sort(
        (a, b) => Math.abs(+b.amount - +b.previous) - Math.abs(+a.amount - +a.previous),
      )[0]
    : undefined;
  const diff = biggest ? Number((+biggest.amount - +biggest.previous).toFixed(2)) : 0;
  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Monthly cash flow</h2>
        <span className="muted">
          {hasBoth
            ? "Compared with " + formatDate(r.prevStart) + " – " + formatDate(r.prevEnd)
            : "No comparable prior period"}
        </span>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-5 md:grid-cols-4 print:grid-cols-4">
        {metrics.map(({ title, value, previous, href }) => {
          const delta = Number((+value - +previous).toFixed(2));
          return (
            <Link key={title} className="min-w-0 hover:text-accent" to={href}>
              <div className="inline-flex items-center gap-1 text-text-secondary">
                {title}
                <ArrowUpRight size={13} />
              </div>
              <div className="mt-1 text-lg font-semibold tracking-tight [overflow-wrap:anywhere] xl:text-2xl">
                {r.hasData ? money(value) : "—"}
              </div>
              {hasBoth && (
                <p className={"mt-1 text-xs " + tone(title === "Spending" ? -delta : delta)}>
                  {delta ? signed(delta) : "No change"}
                </p>
              )}
            </Link>
          );
        })}
        <div>
          <div className="text-text-secondary">Savings rate</div>
          <div className="mt-1 text-lg font-semibold tracking-tight xl:text-2xl">{rate(r.savingsRate)}</div>
        </div>
      </div>
      <p className="mt-5 hidden border-t pt-4 text-[13px] leading-relaxed print:block">
        {r.hasData
          ? +flow.net < 0
            ? "Spending exceeded income by " + money(-Number(flow.net)) + "."
            : +flow.net === 0
              ? "Spending matched income."
              : "You kept " + money(flow.net) + " after spending."
          : "No posted USD income or spending for this period."}
        {biggest && diff !== 0 && (
          <>
            {" "}
            The largest spending change was{" "}
            <Link className="text-link" to={"/spending?month=" + monthOf(r)}>
              {categoryLabel(biggest.category)}
            </Link>
            , {diff < 0 ? "down" : "up"} {money(Math.abs(diff))}.
          </>
        )}
      </p>
    </section>
  );
}

function Trend({ report: r }: { report: MonthlyReport }) {
  const { rolling } = r,
    month = monthOf(r);
  const values = rolling.months.map((m) => Number(m.net));
  const high = Math.max(0, ...values),
    low = Math.min(0, ...values);
  const scale = high === low ? 0 : 88 / (high - low),
    baseline = scale ? 2 + high * scale : 46;
  const compact = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  });
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(month, i - 11));
  return (
    <section className="panel p-5">
      <div className="row flex-wrap">
        <div>
          <h2>Net cash flow over 12 months</h2>
          <p className="muted mt-1">
            {rolling.months.length} of 12 months with activity · {formatDate(rolling.start)} –{" "}
            {formatDate(r.end)}
          </p>
        </div>
        {!!rolling.months.length && (
          <div>
            <span className="text-lg font-semibold">{signed(rolling.net)}</span>{" "}
            <span className="muted">net · {rate(rolling.savingsRate)} savings rate</span>
          </div>
        )}
      </div>
      <div className="relative mt-4 grid grid-cols-12 gap-1 sm:gap-2">
        <div aria-hidden className="absolute inset-x-0 border-t" style={{ top: baseline }} />
        {months.map((month) => {
          const entry = rolling.months.find((m) => m.month === month);
          const n = Number(entry?.net ?? 0);
          const height = Math.max(2, Math.abs(n) * scale);
          const summary = monthName(month) + " · " + (entry ? signed(n) : "No activity");
          return (
            <Link
              className="group min-w-0 rounded-lg text-center hover:bg-surface-hover"
              to={"/report?month=" + month}
              key={month}
              title={summary}
              aria-label={summary}
            >
              <div className="relative h-[92px]" aria-hidden>
                {entry ? (
                  <div
                    className={
                      "absolute inset-x-1 mx-auto max-w-12 rounded-sm " +
                      (n < 0 ? "bg-danger/85" : n > 0 ? "bg-success/85" : "bg-text-muted")
                    }
                    style={{ height, top: n < 0 ? baseline : baseline - height }}
                  />
                ) : (
                  <span className="muted relative top-9">–</span>
                )}
              </div>
              <div className="mt-1 hidden text-[11px] text-text-primary xl:block print:block print:text-[8pt]">
                {entry
                  ? Math.abs(n) >= 100000
                    ? compact.format(n)
                    : money(Math.round(n)).replace(/\.00$/, "")
                  : "—"}
              </div>
              <span className="mt-1 block text-[10px] text-text-muted group-hover:text-accent sm:text-xs">
                <span className="hidden sm:inline">{monthName(month, true)}</span>
                <span className="sm:hidden">{monthName(month, true)[0]}</span>
              </span>
            </Link>
          );
        })}
      </div>
      <p className="muted mt-4 hidden print:block">
        {rolling.months.length
          ? money(rolling.income) +
            " of income and " +
            money(rolling.outflow) +
            " of spending across recorded months. "
          : ""}
        Gaps indicate no posted activity.
      </p>
    </section>
  );
}

function Drivers({ report: r }: { report: MonthlyReport }) {
  const changes = [...r.categories]
    .sort((a, b) =>
      r.hasPrevious
        ? Math.abs(+b.amount - +b.previous) - Math.abs(+a.amount - +a.previous)
        : +b.amount - +a.amount,
    )
    .slice(0, 6);
  return (
    <div className="grid gap-4 xl:grid-cols-2 print:grid-cols-2">
      <section className="panel p-5">
        <div className="panel-title">
          <h2>{r.hasPrevious ? "Largest spending changes" : "Top categories"}</h2>
          <Link className="text-link" to={"/spending?month=" + monthOf(r)}>
            All categories <ArrowUpRight size={13} />
          </Link>
        </div>
        <div className="row muted pb-2">
          <span>Category</span>
          <div className="flex gap-4">
            <span>Spent</span>
            {r.hasPrevious && <span className="w-20 text-right">Change</span>}
          </div>
        </div>
        {r.hasData && changes.length ? (
          changes.map((c) => {
            const diff = Number((+c.amount - +c.previous).toFixed(2));
            const gone = +c.amount === 0 && +c.previous !== 0;
            const range = gone
              ? "/transactions?report=expense&start=" + r.prevStart + "&end=" + r.prevEnd
              : spending(r);
            return (
              <Link
                key={c.category}
                className="row border-t py-3 text-xs hover:text-accent sm:text-[13px]"
                to={range + "&category=" + encodeURIComponent(c.category)}
              >
                <span className="min-w-0">
                  {categoryLabel(c.category)}
                  {gone && <span className="muted block">View previous period</span>}
                </span>
                <div className="flex gap-4">
                  <span>{money(c.amount)}</span>
                  {r.hasPrevious && <span className={"w-20 text-right " + tone(-diff)}>{signed(diff)}</span>}
                </div>
              </Link>
            );
          })
        ) : (
          <p className="muted border-t pt-3">No spending to compare.</p>
        )}
      </section>
      <section className="panel p-5">
        <div className="panel-title">
          <h2>Top merchants</h2>
          <Link to={spending(r)} className="text-link">
            Spending records <ArrowUpRight size={13} />
          </Link>
        </div>
        <div className="row muted pb-2">
          <span>Merchant · transactions</span>
          <span>Net spending</span>
        </div>
        {r.merchants.slice(0, 6).map((m) => (
          <Link
            key={m.name}
            className="row border-t py-3 text-xs hover:text-accent sm:text-[13px]"
            to={spending(r) + "&merchant=" + encodeURIComponent(m.name)}
          >
            <span className="min-w-0 truncate">
              {m.name} <span className="muted">· {m.count}</span>
            </span>
            <span>{money(m.amount)}</span>
          </Link>
        ))}
        {!r.merchants.length && (
          <p className="muted border-t pt-3">No merchants with positive net spending.</p>
        )}
      </section>
    </div>
  );
}

function Balances({ report: r }: { report: MonthlyReport }) {
  const b = r.balances,
    p = r.investments;
  const gaps = b.accounts.filter((a) => a.opening === null || a.closing === null).length;
  if (!b.accounts.length)
    return (
      <div className="panel p-5">
        <h2>Account changes</h2>
        <p className="muted mt-3">Add visible USD accounts to compare account balances.</p>
      </div>
    );
  return (
    <section className="panel p-5">
      <div className="panel-title">
        <h2>Account changes</h2>
        <Link className="text-link" to="/net-worth">
          Net worth history <ArrowUpRight size={13} />
        </Link>
      </div>
      <div className="grid gap-5 md:grid-cols-2 print:grid-cols-2">
        <div>
          <div className="row">
            <span>Balance change</span>
            <b className={"text-lg " + tone(b.change)}>{signed(b.change)}</b>
          </div>
          <div className="row py-2 text-text-secondary">
            <span>Net cash flow</span>
            <span>{signed(r.hasData ? r.current.net : null)}</span>
          </div>
          {p && (
            <Link to={returns(r)} className="row pb-2 text-text-secondary hover:text-accent">
              <span>Investment gain / loss</span>
              <span>{signed(p.gain)}</span>
            </Link>
          )}
          <div className="row border-t pt-2">
            <span title="Balance change after cash flow and estimated investment gains">Other change</span>
            <span>{signed(b.otherChange)}</span>
          </div>
          <p className="muted mt-3 hidden print:block">
            Other change is the difference left after cash flow and estimated investment gains. It can reflect
            loan principal, outside transfers, timing or missing records.
          </p>
        </div>
        <div>
          {p && (
            <div className="mb-3">
              <Link to={returns(r)} className="row hover:text-accent">
                <span className="inline-flex items-center gap-1">
                  Estimated portfolio return <ArrowUpRight size={14} />
                </span>
                <b className={"text-lg " + tone(p.returnPercent)}>{rate(p.returnPercent)}</b>
              </Link>
              <p className="muted mt-1">
                {p.unknownCount
                  ? "Review " + p.unknownCount + " unclear movements. "
                  : p.fundingCount
                    ? "Net funding " + signed(p.netFunding) + ". "
                    : "Assumes no deposits or withdrawals. "}
                {p.returnPercent === null ? "Check account balances and activity." : ""}
              </p>
            </div>
          )}
          {gaps > 0 && (
            <p className="mb-2 text-[13px] text-alert">
              {gaps} {gaps === 1 ? "account needs" : "accounts need"} a closing balance on one or both dates.
              Combined change is unavailable.
            </p>
          )}
          <p className="muted">
            Visible USD accounts only. Manual assets excluded.{" "}
            {r.end === currentDay() && "Today’s values use the latest reported balances."}
          </p>
        </div>
      </div>
      <div className="mt-5">
        <div className="muted grid grid-cols-3 gap-2 pb-2 text-right sm:grid-cols-[1.5fr_1fr_1fr_1fr] print:grid-cols-4">
          <span className="hidden text-left sm:block print:block">Account</span>
          <span>{formatDate(b.openingDate)}</span>
          <span>{formatDate(r.end)}</span>
          <span>Change</span>
        </div>
        {b.accounts.map((a) => {
          const missing = a.opening === null || a.closing === null;
          const path =
            missing && a.source === "import"
              ? "/import?kind=balances&account=" + a.id
              : a.type === "investment"
                ? returns(r) + "&account=" + a.id
                : ledger(r) + "&account=" + a.id;
          return (
            <Link
              className="grid grid-cols-3 items-center gap-2 border-t py-3 text-right text-xs hover:text-accent sm:grid-cols-[1.5fr_1fr_1fr_1fr] sm:text-[13px] print:grid-cols-4"
              key={a.id}
              to={path}
            >
              <span className="col-span-3 truncate text-left sm:col-span-1 print:col-span-1">
                {a.name}
                <span className="muted block truncate">
                  {a.institution}
                  {missing && a.source === "import" ? " · Add balances" : ""}
                </span>
              </span>
              <span>{display(a.opening)}</span>
              <span>{display(a.closing)}</span>
              <span className={tone(a.change)}>{signed(a.change)}</span>
            </Link>
          );
        })}
        <div className="grid grid-cols-3 gap-2 border-t pt-3 text-right text-xs font-semibold sm:grid-cols-[1.5fr_1fr_1fr_1fr] sm:text-[13px] print:grid-cols-4">
          <span className="col-span-3 text-left sm:col-span-1 print:col-span-1">Accounts total</span>
          <span>{display(b.opening)}</span>
          <span>{display(b.closing)}</span>
          <span>{signed(b.change)}</span>
        </div>
      </div>
    </section>
  );
}

function Review({ report: r }: { report: MonthlyReport }) {
  const month = monthOf(r);
  const over = r.budgets.filter((b) => +b.remaining < 0);
  return (
    <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2">
      <section className="panel p-5">
        <div className="panel-title">
          <h2>Budget check</h2>
          <Link className="text-link" to={"/budgets?month=" + month}>
            All limits <ArrowUpRight size={13} />
          </Link>
        </div>
        <p className="muted">
          {!r.budgets.length
            ? "No monthly limits set."
            : !r.hasData
              ? "No posted activity."
              : over.length + " of " + r.budgets.length + " categories over their current monthly limits."}
        </p>
        {over.map((b) => (
          <Link
            key={b.category}
            className="row mt-3 border-t pt-3 text-xs hover:text-accent sm:text-[13px]"
            to={spending(r) + "&category=" + encodeURIComponent(b.category)}
          >
            <div>
              {categoryLabel(b.category)}
              <p className="muted">
                {money(b.spent)} of {money(b.limit)}
              </p>
            </div>
            <span className="shrink-0 text-alert">{money(-Number(b.remaining))} over</span>
          </Link>
        ))}
      </section>
      <section className="panel p-5">
        <div className="panel-title">
          <h2>Statement checks</h2>
          <Link className="text-link" to={"/cash-flow?month=" + month}>
            Reconcile <ArrowUpRight size={13} />
          </Link>
        </div>
        <div className="space-y-2.5 text-[13px]">
          <Link className="row hover:text-accent" to={ledger(r) + "&report=uncategorized"}>
            <span>Uncategorized entries</span>
            {r.uncategorized}
          </Link>
          <Link className="row hover:text-accent" to={ledger(r) + "&report=pending"}>
            <span>Pending entries excluded</span>
            {r.pending}
          </Link>
          <Link className="row hover:text-accent" to={ledger(r) + "&report=transfer"}>
            <span>Transfers or card payments excluded</span>
            {r.excludedTransfers}
          </Link>
          {!!r.excludedDuplicates && (
            <Link className="row hover:text-accent" to={ledger(r) + "&report=duplicate"}>
              <span>Approved duplicates excluded</span>
              {r.excludedDuplicates}
            </Link>
          )}
          <Link className="row hover:text-accent" to={ledger(r) + "&report=currency"}>
            <span>Other or missing currencies excluded</span>
            {r.excludedCurrency}
          </Link>
        </div>
      </section>
    </div>
  );
}

export function MonthlyReportRoute() {
  const { month, select } = useMonth();
  const { session } = useAuth();
  const {
    data: r,
    isPending,
    error,
  } = useQuery({
    queryKey: ["review", "monthly-report", month],
    queryFn: () => api.get<MonthlyReport>("/aggregations/report", { month }),
  });
  return (
    <div className="report mx-auto max-w-[1220px] tabular-nums">
      <div className="heading">
        <div>
          <h1>Monthly report</h1>
          <p className="muted mt-1 hidden print:block">
            {session?.user.email === "Sample data" ? "Sample data · " : ""}
            {monthName(month)}
            {r ? " · Through " + formatDate(r.end) : ""} · USD
          </p>
        </div>
        <div className="flex flex-wrap gap-3 print:hidden">
          <MonthPicker month={month} select={select} />
          <Link className="btn" to={"/monthly-close?month=" + month}>
            Monthly close
          </Link>
          <button className="btn" disabled={!r || !!error} onClick={() => {
            if(import.meta.env.MODE!=="ios")return window.print();
            void import("@/ios/ledger").then(({ledger})=>ledger.printReport()).catch(()=>window.alert("Couldn’t open the print sheet."));
          }}>
            <Printer size={15} />
            Print or save PDF
          </button>
        </div>
      </div>
      {error ? (
        <div className="panel p-5 text-danger" role="alert">
          {error.message}
        </div>
      ) : isPending ? (
        <div className="panel h-60 animate-pulse" />
      ) : (
        <div className="space-y-4">
          <Snapshot report={r} />
          <Trend report={r} />
          <Drivers report={r} />
          <div className="report-page space-y-4">
            <h2 className="hidden print:block">Fin · {monthName(month)} · Account review</h2>
            <Balances report={r} />
            <Review report={r} />
            <p className="muted hidden print:block">
              Fin · Based on recorded balances and posted USD transactions. Review statement dates, prices and
              any missing history before relying on the totals. Printed copies contain private financial
              information.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
