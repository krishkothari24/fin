import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { ArrowUpRight, Info } from "lucide-react";
import type { InvestmentPerformance, PerformancePeriod, PortfolioReview } from "@fin/shared";
import { FormField } from "@/components/ui/form-field";
import { api } from "@/lib/api";
import { currentDay, formatDate, money, monthName, shiftMonth } from "@/lib/format";

const amount = (n: string | null) => (n === null ? "—" : money(n));
const colored = (n: string | number | null) =>
  n === null || Number(n) === 0 ? "" : Number(n) < 0 ? "text-danger" : "text-success";
const percent = (n: number | null) => (n === null ? "—" : (n > 0 ? "+" : "") + n.toFixed(2) + "%");

function Notice({ period: r }: { period: InvestmentPerformance }) {
  const issues: string[] = [];
  if (r.opening === null)
    issues.push(
      "Missing closing balances for " + formatDate(r.openingDate) + " (the day before the period).",
    );
  if (r.closing === null) issues.push("Missing balances for " + formatDate(r.end) + ".");
  if (r.unknownCount)
    issues.push(
      "Review " +
        r.unknownCount +
        " unclear cash or security movements. Returns are unavailable until these are resolved.",
    );
  if (r.gain !== null && r.returnPercent === null)
    issues.push("The balances or weighted capital are too low to estimate a percentage.");
  return (
    <div className="mt-4 flex gap-2 border-t pt-3">
      <Info size={15} className={"mt-0.5 shrink-0 " + (issues.length ? "text-alert" : "text-text-muted")} />
      <div className="muted">
        {issues.length > 0 && <div className="mb-1 text-alert">{issues.join(" ")}</div>}
        {!r.fundingCount && !r.unknownCount && "Assumes no deposits or withdrawals. "}
        {r.provisional && "The ending balance uses the most recent account value and is provisional. "}
        Check statements for missing cash movements.{" "}
        {r.excludedAccounts > 0 && r.excludedAccounts + " non-USD accounts excluded."}
      </div>
    </div>
  );
}

function History({
  rows,
  onPick,
  selected,
}: {
  rows: PerformancePeriod[];
  onPick: (start: string, end: string) => void;
  selected: PerformancePeriod;
}) {
  const peak = Math.max(0.01, ...rows.map((r) => Math.abs(r.returnPercent ?? 0)));
  return (
    <section className="panel p-4 sm:p-5">
      <h2>Monthly returns</h2>
      <p className="muted mt-1">
        Up to 12 months through {formatDate(selected.end)}. Choose a month to see its records.
      </p>
      {rows.length === 0 ? (
        <p className="muted mt-5">Add month-end balances to see the trend.</p>
      ) : (
        <div className="mt-4">
          <div className="muted mb-1 grid grid-cols-[76px_1fr_auto] gap-2">
            <span>Month</span>
            <span className="text-right">Gain / loss</span>
            <span className="w-16 text-right">Return</span>
          </div>
          {rows.map((r) => {
            const rate = r.returnPercent;
            const label = monthName(r.start.slice(0, 7), true) + " " + r.start.slice(0, 4);
            const partial =
              Number(r.end.slice(-2)) !==
              new Date(Date.parse(shiftMonth(r.start.slice(0, 7), 1) + "-01") - 86400000).getUTCDate();
            return (
              <button
                key={r.start}
                className="grid w-full grid-cols-[76px_1fr_auto] items-center gap-2 border-t py-2.5 text-left text-xs hover:bg-white/5 aria-pressed:text-accent sm:text-[13px]"
                aria-pressed={r.start === selected.start && r.end === selected.end}
                onClick={() => onPick(r.start, r.end)}
              >
                <span>
                  {partial ? monthName(r.start.slice(0, 7), true) + " 1–" + Number(r.end.slice(-2)) : label}
                </span>
                <div className="row">
                  <div className="relative hidden h-4 flex-1 sm:block" aria-hidden>
                    <div className="absolute inset-y-0 left-1/2 border-l" />
                    {rate !== null && rate !== 0 && (
                      <div
                        className={
                          "absolute top-1 h-2 rounded-xs " +
                          (rate < 0 ? "right-1/2 bg-danger" : "left-1/2 bg-success")
                        }
                        style={{ width: (Math.abs(rate) / peak) * 50 + "%", minWidth: 2 }}
                      />
                    )}
                  </div>
                  <span className="ml-auto text-right sm:w-28">{amount(r.gain)}</span>
                </div>
                <span className={"w-16 text-right font-medium " + colored(rate)}>{percent(rate)}</span>
              </button>
            );
          })}
        </div>
      )}
      <p className="muted mt-3">
        A dash means the account history or capital base is insufficient for an estimate.
      </p>
    </section>
  );
}

function Records({ data: r }: { data: InvestmentPerformance }) {
  return (
    <div className="min-w-0 space-y-4">
      <section className="panel p-4 sm:p-5">
        <h2>Account balances</h2>
        {r.accounts.map((a) => (
          <div className="mt-4 border-t pt-3" key={a.id}>
            <p className="font-medium [overflow-wrap:anywhere]">{a.name}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div>
                <div className="muted">{formatDate(r.openingDate)}</div>
                {amount(a.opening)}
              </div>
              <div className="text-right">
                <div className="muted">{formatDate(r.end)}</div>
                {amount(a.closing)}
              </div>
            </div>
            {a.source === "import" && (
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
                <Link className="text-link" to={"/import?account=" + a.id + "&kind=balances"}>
                  Import balances
                </Link>
                <Link className="text-link" to={"/import?account=" + a.id + "&edit=trade"}>
                  Record activity
                </Link>
              </div>
            )}
          </div>
        ))}
      </section>
      <section className="panel p-4 sm:p-5">
        <h2>Cash movements</h2>
        <p className="muted mt-1">
          {r.movements.length === 0
            ? "No external funding recorded for this period."
            : "Deposits, withdrawals and activity requiring review."}{" "}
          {r.fundingCount + r.unknownCount > r.movements.length
            ? "Showing the latest 100. All movements count toward the totals."
            : ""}
        </p>
        {r.movements.map((m) => (
          <Link
            className="row mt-3 border-t pt-3 text-[13px] hover:text-accent"
            key={m.id}
            to={"/investments?tab=activity&id=" + m.id}
          >
            <div className="min-w-0">
              <p className="truncate">{m.name}</p>
              <p className="muted truncate">
                {formatDate(m.date)} · {m.account}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {m.amount === null ? (
                <span className="text-alert">Review</span>
              ) : (
                (+m.amount > 0 ? "+" : "") + money(m.amount)
              )}
              <ArrowUpRight size={13} />
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}

export function Returns({ review }: { review: PortfolioReview }) {
  const [params, setParams] = useSearchParams();
  const day = currentDay(),
    month = day.slice(0, 7),
    first = month + "-01";
  const start = params.get("start") || first,
    end = params.get("end") || day,
    account = params.get("account") || "";
  const select = (from: string, through: string, id = account) =>
    setParams({ tab: "returns", start: from, end: through, ...(id ? { account: id } : {}) });
  const groups = ["taxable", "retirement"]
    .map((status) => ({
      label: status === "taxable" ? "Taxable accounts" : "Retirement accounts",
      ids: review.accounts
        .filter((a) => a.status === status)
        .map((a) => a.id)
        .sort(),
    }))
    .filter((g) => g.ids.length > 1 && g.ids.length <= 100);
  const quick = [
    ["This month", first, day],
    [
      "Last month",
      shiftMonth(month, -1) + "-01",
      new Date(Date.parse(first) - 86400000).toISOString().slice(0, 10),
    ],
    ["YTD", day.slice(0, 4) + "-01-01", day],
  ];
  const {
    data: r,
    error,
    isPending,
  } = useQuery({
    queryKey: ["portfolio", "performance", start, end, account],
    queryFn: () =>
      api.get<InvestmentPerformance>("/investments/performance", {
        start,
        end,
        accountId: account || undefined,
      }),
    retry: false,
  });
  return (
    <div className="space-y-4">
      <div className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="row grow flex-wrap xl:grow-0">
            <select
              aria-label="Returns account"
              className="input w-full sm:w-auto sm:max-w-72"
              value={account}
              onChange={(e) => select(start, end, e.target.value)}
            >
              <option value="">All investment accounts</option>
              {groups.map((g) => (
                <option key={g.label} value={g.ids.join(",")}>
                  {g.label}
                </option>
              ))}
              {account.includes(",") && !groups.some((g) => g.ids.join(",") === account) && (
                <option value={account}>Selected accounts ({account.split(",").length})</option>
              )}
              {review.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.institution} · {a.name}
                </option>
              ))}
            </select>
            <div className="segmented">
              {quick.map(([label, from, through]) => (
                <button
                  key={label}
                  aria-pressed={start === from && end === through}
                  onClick={() => select(from, through)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <form
            key={start + end}
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              select(String(values.get("start")), String(values.get("end")));
            }}
          >
            <FormField label="Return start">
              <input
                className="input"
                type="date"
                name="start"
                required
                min="1900-01-01"
                max={day}
                defaultValue={start}
              />
            </FormField>
            <FormField label="Return end">
              <input
                className="input"
                type="date"
                name="end"
                required
                min="1900-01-01"
                max={day}
                defaultValue={end}
              />
            </FormField>
            <button className="btn">Apply dates</button>
          </form>
        </div>
        {error ? (
          <p className="mt-4 text-danger" role="alert">
            {error.message}
          </p>
        ) : isPending ? (
          <div className="mt-5 h-32 animate-pulse rounded-xl bg-white/5" />
        ) : !r.accounts.length ? (
          <p className="mt-4">
            This calculation needs a visible USD brokerage or retirement account.{" "}
            <Link className="text-link" to="/import">
              Import an account →
            </Link>
          </p>
        ) : (
          <>
            <div className="mt-5 grid gap-4 border-t pt-5 sm:grid-cols-[1fr_1fr_1.2fr]">
              <div>
                <p className="text-text-secondary">Estimated return</p>
                <p
                  className={"mt-1 text-3xl font-semibold tracking-tight " + colored(r.returnPercent)}
                  data-testid="period-return"
                >
                  {percent(r.returnPercent)}
                </p>
                <p className="muted mt-1">
                  Gain / loss{" "}
                  <span className={colored(r.gain)} data-testid="period-gain">
                    {amount(r.gain)}
                  </span>
                </p>
              </div>
              <div className="space-y-2 text-[13px]">
                <div className="row">
                  <span className="muted">Opening balance</span>
                  {amount(r.opening)}
                </div>
                <div className="row">
                  <span className="muted">Closing balance</span>
                  {amount(r.closing)}
                </div>
                <div className="row border-t pt-2">
                  <span>Change</span>
                  {amount(r.change)}
                </div>
              </div>
              <div className="space-y-2 text-[13px]">
                <div className="row">
                  <span className="muted">Deposits</span>
                  {money(r.deposits)}
                </div>
                <div className="row">
                  <span className="muted">Withdrawals</span>
                  {money(r.withdrawals)}
                </div>
                <div className="row border-t pt-2">
                  <span>Net funding</span>
                  {money(r.netFunding)}
                </div>
              </div>
            </div>
            <Notice period={r} />
            <details className="muted mt-2">
              <summary className="cursor-pointer text-accent">How returns are estimated</summary>
              <p className="mt-2">
                The change in total account value, including cash, less net deposits gives the estimated gain
                or loss. Modified Dietz divides that gain by opening capital adjusted for the days each
                deposit or withdrawal was invested. We assume end-of-day funding. Trading, fees and reinvested
                income stay inside the return. The percentage covers just this period and is not annualized.
                Large cash flows or volatile markets can make this estimate less accurate.
              </p>
            </details>
          </>
        )}
      </div>
      {r && r.accounts.length > 0 && (
        <div className="grid items-start gap-4 xl:grid-cols-[1.1fr_1fr]">
          <History rows={r.history} selected={r} onPick={select} />
          <Records data={r} />
        </div>
      )}
    </div>
  );
}
