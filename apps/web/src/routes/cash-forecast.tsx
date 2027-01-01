import { accountLabel } from "@/lib/account-label";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CashForecastEvent, CashForecastInputs } from "@fin/shared";
import { api } from "@/lib/api";
import { formatDate, money } from "@/lib/format";
import { useAccounts } from "@/lib/queries";

const shortDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const shortMoney = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  notation: "compact",
});

function cents(value: string) {
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const magnitude = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return value.startsWith("-") ? -magnitude : magnitude;
}

const dollars = (value: bigint) => Number(value) / 100;
const cash = (value: bigint) => money(dollars(value));

const eventLabels = {
  deposit: "Payday or deposit",
  bill: "Bill",
  subscription: "Subscription",
  recurring: "Recurring payment",
  transfer: "What-if transfer",
};

function project(
  inputs: CashForecastInputs,
  startingBalance: string,
  bills: string[],
  transfer: { amount: string; date: string } | null,
) {
  const events = new Map<string, CashForecastEvent[]>();
  for (const event of [
    ...inputs.scheduled,
    ...inputs.optionalBills.filter((bill) => bills.includes(bill.id)),
  ]) {
    const onDate = events.get(event.date) ?? [];
    onDate.push(event);
    events.set(event.date, onDate);
  }

  let balance = cents(startingBalance);
  const moved = transfer ? cents(transfer.amount) : 0n;
  const first = Date.parse(inputs.start);
  return Array.from({ length: 30 }, (_, index) => {
    const date = new Date(first + index * 86400000).toISOString().slice(0, 10);
    const activity = events.get(date) ?? [];
    for (const event of activity) {
      const change = cents(event.amount);
      balance += event.kind === "deposit" ? change : -change;
    }
    return {
      date,
      activity,
      baseline: balance,
      scenario: transfer && date >= transfer.date ? balance - moved : balance,
      transfer: !!transfer && moved > 0n && date === transfer.date,
    };
  });
}

export function CashForecastRoute() {
  const accounts = useAccounts();
  const [choice, setChoice] = useState("");
  const checking =
    accounts.data?.filter(
      (account) =>
        !account.isHidden &&
        account.type === "depository" &&
        account.subtype === "checking" &&
        account.currency === "USD",
    ) ?? [];
  const selected =
    checking.find((account) => account.id === choice) ??
    checking.find((account) => account.currentBalance !== null) ??
    checking[0];
  const forecast = useQuery({
    queryKey: ["recurring", "cash-forecast", selected?.id],
    queryFn: () =>
      api.get<CashForecastInputs>("/recurring/cash-forecast", {
        accountId: selected?.id,
      }),
    enabled: !!selected,
  });

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="heading">
        <h1>30-day cash forecast</h1>
        {!!selected && (
          <label className="grid w-full max-w-sm gap-1.5 text-[12px] font-medium text-text-muted sm:w-auto">
            <span className="sr-only">Checking account</span>
            <select
              className="input min-w-0 text-text-primary"
              value={selected.id}
              onChange={(event) => setChoice(event.target.value)}
            >
              {checking.map((account) => (
                <option key={account.id} value={account.id}>
                  {accountLabel(account.name, account.mask)}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      {accounts.isError || forecast.isError ? (
        <div className="panel p-4 text-sm" role="alert">
          Couldn’t load the cash forecast.{" "}
          <button
            type="button"
            className="text-link"
            onClick={() =>
              void (accounts.isError ? accounts.refetch() : forecast.refetch())
            }
          >
            Try again
          </button>
        </div>
      ) : accounts.isPending || (selected && forecast.isPending) ? (
        <p className="panel p-4 text-sm text-text-muted" role="status">
          Loading cash forecast…
        </p>
      ) : !selected ? (
        <div className="panel p-5 text-sm">
          <p>Add a USD checking account to see a forecast.</p>
          <Link className="mt-2 text-link" to="/accounts">
            Open accounts
          </Link>
        </div>
      ) : !forecast.data || forecast.data.startingBalance === null ? (
        <div className="panel p-5 text-sm">
          <p>
            This checking account needs a saved balance before Fin can project
            it.
          </p>
          <Link className="mt-2 text-link" to="/accounts">
            Open accounts
          </Link>
        </div>
      ) : (
        <Forecast
          key={selected.id}
          inputs={forecast.data}
          startingBalance={forecast.data.startingBalance}
        />
      )}
    </div>
  );
}

const phone = import.meta.env.MODE === "ios";

function Forecast({
  inputs,
  startingBalance,
}: {
  inputs: CashForecastInputs;
  startingBalance: string;
}) {
  const [scenarioEnabled, setScenarioEnabled] = useState(!phone);
  const [amount, setAmount] = useState(phone ? "" : "500");
  const [transferDate, setTransferDate] = useState("");
  const [bills, setBills] = useState<string[]>([]);
  const date = transferDate || inputs.start;
  const value = amount.trim() || "0";
  const badAmount = !/^\d{1,12}(\.\d{0,2})?$/.test(value);
  const badDate = date < inputs.start || date > inputs.end;
  const transfer =
    !scenarioEnabled || badAmount || badDate || (phone && cents(value) === 0n)
      ? null
      : { amount: value, date };
  const days = project(inputs, startingBalance, bills, transfer);
  const lowest = days.reduce((low, day) =>
    day.baseline < low.baseline ? day : low,
  );
  const scenarioLow = days.reduce((low, day) =>
    day.scenario < low.scenario ? day : low,
  );
  const activity = days.filter((day) => day.activity.length || day.transfer);
  const series = days.map((day) => ({
    date: day.date,
    baseline: dollars(day.baseline),
    scenario: transfer ? dollars(day.scenario) : undefined,
  }));

  const transferForm = (
    <section
      className="panel space-y-4 p-4 sm:p-5"
      aria-labelledby="brokerage-scenario"
    >
      <div>
        <h2 id="brokerage-scenario" className="text-sm font-semibold">
          Test a brokerage transfer
        </h2>
        <p className="mt-1 text-[12px] text-text-muted">
          Simulates money leaving checking.
        </p>
      </div>
      <div className="grid gap-3 min-[390px]:grid-cols-2">
        <label className="grid gap-1.5 text-[12px] font-medium">
          Amount (USD)
          <input
            className="input w-full min-w-0"
            inputMode="decimal"
            value={amount}
            aria-invalid={badAmount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="grid gap-1.5 text-[12px] font-medium">
          Transfer date
          <input
            className="input w-full min-w-0"
            type="date"
            value={date}
            min={inputs.start}
            max={inputs.end}
            aria-invalid={badDate}
            onChange={(event) => setTransferDate(event.target.value)}
          />
        </label>
      </div>
      {badAmount && (
        <p className="text-[12px] text-danger" role="alert">
          Enter a dollar amount with up to two decimal places.
        </p>
      )}
      {badDate && (
        <p className="text-[12px] text-danger" role="alert">
          Choose a date within this forecast.
        </p>
      )}
    </section>
  );

  return (
    <>
      <div className={phone ? "" : "grid items-stretch gap-4 lg:grid-cols-3"}>
        {!phone && transferForm}
        <div
          className={
            phone
              ? "grid gap-3 sm:grid-cols-2"
              : "grid grid-cols-2 gap-4 lg:col-span-2"
          }
          aria-live="polite"
        >
          <LowBalance
            label="Lowest projected balance"
            value={lowest.baseline}
            date={lowest.date}
          />
          {(!phone || transfer) && (
            <LowBalance
              label="Lowest with transfer"
              value={transfer ? scenarioLow.scenario : null}
              date={scenarioLow.date}
            />
          )}
        </div>
      </div>
      <section className="panel p-4 sm:p-5" aria-label="Daily balance forecast">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">
              Projected checking balance
            </h2>
            <p className="mt-1 text-[12px] text-text-muted">
              {shortDate.format(new Date(inputs.start))} –{" "}
              {shortDate.format(new Date(inputs.end))} · Starting balance{" "}
              {money(startingBalance)}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 text-[12px] text-text-muted">
            <span className="flex items-center gap-1.5">
              <span className="dot bg-success" />
              {phone && !transfer ? "Projected balance" : "Without transfer"}
            </span>
            {transfer && (
              <span className="flex items-center gap-1.5">
                <span className="dot bg-[#4f73ce]" />
                With transfer
              </span>
            )}
          </div>
        </div>
        <div className="h-56 min-w-0 sm:h-65">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart
              data={series}
              margin={{ top: 8, right: 10, bottom: 0, left: 0 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--color-border-subtle)"
              />
              <XAxis
                dataKey="date"
                ticks={[0, 7, 14, 21, 29].map((index) => days[index].date)}
                tick={{ fill: "var(--color-text-muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) =>
                  shortDate.format(new Date(String(value)))
                }
              />
              <YAxis
                width={52}
                tick={{ fill: "var(--color-text-muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                domain={["auto", "auto"]}
                tickFormatter={(value) => shortMoney.format(Number(value))}
              />
              {days.some(
                (day) => day.baseline <= 0n || (transfer && day.scenario <= 0n),
              ) && (
                <ReferenceLine
                  y={0}
                  stroke="#f87171"
                  strokeDasharray="4 4"
                  ifOverflow="extendDomain"
                />
              )}
              <Tooltip
                labelFormatter={(value) => formatDate(String(value))}
                formatter={(value) => money(Number(value))}
                contentStyle={{
                  background: "var(--color-surface)",
                  border: "1px solid var(--color-border-subtle)",
                  borderRadius: 10,
                }}
              />
              <Line
                name={
                  phone && !transfer ? "Projected balance" : "Without transfer"
                }
                dataKey="baseline"
                type="stepAfter"
                stroke="#128664"
                strokeWidth={2.2}
                dot={false}
                isAnimationActive={false}
              />
              {transfer && (
                <Line
                  name="With transfer"
                  dataKey="scenario"
                  type="stepAfter"
                  stroke="#4f73ce"
                  strokeWidth={2.2}
                  dot={false}
                  isAnimationActive={false}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="text-[12px] text-text-muted">
          Estimates exclude unscheduled spending.
        </p>
      </section>
      {phone && (
        <div className="grid gap-3">
          <button
            type="button"
            className="btn justify-self-start"
            aria-expanded={scenarioEnabled}
            onClick={() => setScenarioEnabled(!scenarioEnabled)}
          >
            {scenarioEnabled ? "Close transfer scenario" : "Test a transfer"}
          </button>
          {scenarioEnabled && transferForm}
        </div>
      )}
      <section
        className="panel overflow-hidden"
        aria-label="Card and loan payments"
      >
        <div className="space-y-1 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-semibold">Card and loan payments</h2>
          <p className="text-[12px] text-text-muted">
            Select bills paid from this account.
          </p>
        </div>
        {inputs.optionalBills.length ? (
          <ul className="divide-y divide-border-subtle border-t border-border-subtle">
            {inputs.optionalBills.map((bill) => (
              <li key={bill.id}>
                <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-surface-hover sm:px-5">
                  <input
                    type="checkbox"
                    className="shrink-0 accent-accent"
                    checked={bills.includes(bill.id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setBills((current) =>
                        checked
                          ? [...current, bill.id]
                          : current.filter((id) => id !== bill.id),
                      );
                    }}
                  />
                  <span className="flex-1">{bill.name}</span>
                  <span className="shrink-0 text-text-muted">
                    {shortDate.format(new Date(bill.date))}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {money(bill.amount)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 pb-3 text-[12px] text-text-muted sm:px-5">
            No dated card or loan bills in this window.
          </p>
        )}
      </section>
      <section
        className="panel overflow-hidden"
        aria-label="Projected activity"
      >
        <h2 className="border-b border-border-subtle px-4 py-3 text-sm font-semibold sm:px-5">
          Projected activity
        </h2>
        {!inputs.scheduled.some((event) => event.kind === "deposit") && (
          <p className="px-4 py-3 text-[12px] text-text-muted sm:px-5">
            No dates for paydays or recurring deposits in this window.
          </p>
        )}
        {!!inputs.undated.length && (
          <p className="px-4 py-3 text-[12px] text-text-muted sm:px-5">
            Check dates or amounts for {inputs.undated.join(", ")} in{" "}
            <Link className="text-link" to="/recurring">
              Bills &amp; subscriptions
            </Link>
            .
          </p>
        )}
        {!activity.length && (
          <p className="px-4 py-3 text-[13px] text-text-muted sm:px-5">
            No dated activity to show.
          </p>
        )}
        <div className="divide-y divide-border-subtle">
          {activity.map((day) => (
            <div key={day.date} className="space-y-2.5 px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <h3 className="text-[13px] font-semibold">
                  {formatDate(day.date)}
                </h3>
                <p className="text-right text-[12px] text-text-muted tabular-nums">
                  {cash(day.baseline)}
                  {(!phone || transfer) && " without transfer"}
                  {transfer && <> · {cash(day.scenario)} with transfer</>}
                </p>
              </div>
              <ul className="space-y-1.5">
                {day.activity.map((event) => (
                  <li
                    className="flex items-center justify-between gap-3 text-[13px]"
                    key={event.id}
                  >
                    <span className="min-w-0">
                      <Link to={event.href} className="text-link">
                        {event.name}
                      </Link>
                      <span className="ml-2 text-[11px] text-text-muted">
                        {eventLabels[event.kind]}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {event.kind === "deposit" ? "+" : "−"}
                      {money(event.amount)}
                    </span>
                  </li>
                ))}
                {day.transfer && transfer && (
                  <li className="flex justify-between gap-3 text-[13px] text-accent">
                    <span>
                      Brokerage transfer{" "}
                      <span className="ml-1 text-[11px]">
                        {eventLabels.transfer}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      −{money(transfer.amount)}
                    </span>
                  </li>
                )}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function LowBalance({
  label,
  value,
  date,
}: {
  label: string;
  value: bigint | null;
  date: string;
}) {
  return (
    <section className="panel flex flex-col justify-center gap-1 p-4 sm:p-5">
      <h2 className="text-[12px] font-medium text-text-muted">{label}</h2>
      <p
        className={`text-xl font-semibold tracking-tight tabular-nums break-all sm:text-2xl ${value !== null && value < 0n ? "text-danger" : ""}`}
      >
        {value === null ? "—" : cash(value)}
      </p>
      {value !== null && (
        <time dateTime={date} className="text-[12px] text-text-muted">
          {formatDate(date)}
        </time>
      )}
    </section>
  );
}
