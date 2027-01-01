import { PriceEditor } from "@/components/price-editor";
import { useScenario } from "@/hooks/use-scenario";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, ChevronDown, FileUp, Sparkles, Plus, X } from "lucide-react";
import { accountLabel } from "@/lib/account-label";
import type { PortfolioReview } from "@fin/shared";
import { useAccounts, useHoldings, useInvestmentTransactions, usePortfolio } from "@/lib/queries";
import { currentDay, formatDate, formatMoney, money } from "@/lib/format";
import { api } from "@/lib/api";
import { Returns } from "./returns";
import { AskRoute, Chat } from "./ask";
import { palette } from "@/lib/palette";
import { useToast } from "@/hooks/use-toast";
import { FormField } from "@/components/ui/form-field";
import { Modal, ModalActions, ModalCancelButton } from "@/components/ui/dialog";
import { PhoneSheet } from "@/ios/sheet";

const phone = import.meta.env.MODE === "ios";
const tabs = [
  ["holdings", "Holdings"],
  ["returns", "Returns"],
  ["allocation", "Allocation"],
  ["tax", "Tax review"],
  ["activity", "Activity"],
];
const toolTabs = ["allocation", "tax"];

function InvestmentNavigation({ tab, select }: { tab: string; select: (key: string) => void }) {
  const [tools, setTools] = useState(false);
  const choices = phone ? tabs.filter(([key]) => !toolTabs.includes(key)) : tabs;
  const currentTool = tabs.find(([key]) => key === tab && toolTabs.includes(key))?.[1];
  return (
    <div className="investment-tabs mb-5 flex justify-between gap-1 border-b text-[12px] sm:justify-start sm:gap-5 sm:text-[13px]" role="group" aria-label="Investment view">
      {choices.map(([key, label]) => (
        <button
          type="button"
          key={key}
          aria-pressed={tab === key}
          className={phone ? undefined : "shrink-0 border-b-2 px-0.5 pb-3 font-medium " + (
            tab === key ? "border-accent text-accent" : "border-transparent text-text-secondary hover:text-text-primary"
          )}
          onClick={() => select(key)}
        >
          {label}
        </button>
      ))}
      {phone && (
        <Dialog.Root open={tools} onOpenChange={setTools}>
          <Dialog.Trigger type="button" data-active={!!currentTool}>
            {currentTool ?? "Tools"}
            <ChevronDown size={14} aria-hidden />
          </Dialog.Trigger>
          {tools && (
            <PhoneSheet title="Investment tools" closeLabel="Close investment tools" dismiss={() => setTools(false)}>
              <div className="panel investment-tools">
                {tabs.filter(([key]) => toolTabs.includes(key)).map(([key, label]) => (
                  <button key={key} type="button" aria-pressed={tab === key} onClick={() => {
                    select(key);
                    setTools(false);
                  }}>
                    {label}
                  </button>
                ))}
              </div>
            </PhoneSheet>
          )}
        </Dialog.Root>
      )}
    </div>
  );
}

const tone = (v: string) =>
  Number(v) < 0 ? "text-danger" : Number(v) > 0 ? "text-success" : "text-text-secondary";
const gain = (v: string) => (
  <span className={tone(v)}>
    {Number(v) > 0 ? "+" : ""}
    {money(v)}
  </span>
);
function stale(day: string | null) {
  return !day || Date.parse(currentDay()) - Date.parse(day) > 7 * 86400000;
}
function Summary({ review: r }: { review: PortfolioReview }) {
  const { data } = useHoldings();
  const { data: accounts } = useAccounts();
  const byType = r.types;
  const stops: string[] = [];
  let angle = 0;
  for (const [i, { percent }] of byType.entries()) {
    stops.push(palette[i % palette.length] + " " + angle + "% " + (angle + percent) + "%");
    angle += percent;
  }
  const gradient = stops.join(",");
  return (
    <div className="portfolio-summary mb-5 grid gap-4 xl:grid-cols-[1fr_1.25fr]">
      <section className="panel p-5">
        <div className="text-text-secondary">Portfolio value</div>
        <div className="mt-1 text-3xl font-semibold tracking-tight">{money(r.total)}</div>
        <div className="mt-4 grid grid-cols-2 gap-2 border-t pt-4">
          <div>
            <p className="muted">Known cost basis</p>
            <div className="mt-1 text-base font-semibold">{data ? money(data.totals.costBasis) : "—"}</div>
          </div>
          <div>
            <p className="muted">Unrealized gain/loss</p>
            <div className="mt-1 text-base font-semibold">{gain(r.gain)}</div>
          </div>
        </div>
        {(r.unknownBasis > 0 || r.excluded > 0) && (
          <p className="mt-3 text-xs text-alert">
            {[
              r.unknownBasis > 0 && r.unknownBasis + " missing cost basis",
              r.excluded > 0 && r.excluded + " unpriced or unsupported",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </section>
      <section className="asset-mix panel flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex min-w-[150px] flex-1 items-center gap-5">
          <div
            className="grid size-[122px] shrink-0 place-items-center rounded-full"
            style={{ background: gradient ? "conic-gradient(" + gradient + ")" : "#293245" }}
          >
            <div className="grid size-[96px] place-content-center rounded-full bg-surface text-center">
              <b className="text-xl">{r.allocation.filter((a) => +a.value > 0).length}</b>
              <span className="muted">Securities</span>
            </div>
          </div>
          <div className="flex-1">
            <h2 className="mb-3">Asset mix</h2>
            {byType.map((t, i) => (
              <div key={t.name} className="row py-1 text-[12px]">
                <span className="inline-flex items-center gap-2 capitalize">
                  <span className="dot" style={{ background: palette[i % palette.length] }} />
                  {t.name === "etf" ? "ETF" : t.name}
                </span>
                {t.percent}%
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-[160px] flex-1 space-y-3 sm:border-l sm:pl-4">
          {r.accounts.map((a) => (
            <div key={a.id}>
              <p className="muted">
                {accountLabel(a.name, accounts?.find((entry) => entry.id === a.id)?.mask)}
              </p>
              <span className="font-medium">{money(a.value)}</span>
              {a.balance !== null && Math.abs(+a.balance - +a.value) > 0.01 && (
                <p className="text-xs text-alert">
                  Balance {money(a.balance)} · check cash or missing holdings
                </p>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function Holdings({ review: r }: { review: PortfolioReview }) {
  const { data, isError } = useHoldings();
  const [params, setParams] = useSearchParams();
  const account = params.get("account");
  const accounts = useAccounts();
  const [search, setSearch] = useState("");
  const rows = (data?.holdings ?? []).filter(
    (h) =>
      (!account || account === h.accountId) &&
      [h.security.tickerSymbol, h.security.name].join(" ").toLowerCase().includes(search.toLowerCase()),
  );
  const masks = new Map(accounts.data?.map((a) => [a.id, a.mask]));
  const positions = rows.map((h) => {
    const a = r.accounts.find((a) => a.id === h.accountId);
    const fmt = (v: string | null) => (v === null ? "—" : formatMoney(v, h.currency));
    const taxLots = !!h.taxLots?.length && (
      <details className="mt-1 max-w-52 whitespace-normal">
        <summary className="cursor-pointer py-2 text-accent">
          {h.taxLots.length} tax {h.taxLots.length === 1 ? "lot" : "lots"}
        </summary>
        {h.taxLots.map((lot, index) => (
          <div key={index} className="border-t py-2 text-xs">
            <p>
              {lot.acquired ? formatDate(lot.acquired) : "Date unknown"}
              {lot.short ? " · Short position" : ""}
            </p>
            <p>
              {lot.quantity ?? "—"} units · Basis {fmt(lot.basis)}
            </p>
            <p>Value {fmt(lot.value)}</p>
          </div>
        ))}
      </details>
    );
    const weight =
      +r.total > 0 &&
      h.quantity !== null &&
      +h.quantity >= 0 &&
      h.value !== null &&
      +h.value >= 0 &&
      h.currency === "USD"
        ? ((+h.value / +r.total) * 100).toFixed(1) + "%"
        : "—";
    if (phone) {
      const symbol = h.security.tickerSymbol;
      const name = h.security.name;
      return (
        <details className="holding" key={h.id}>
          <summary>
            <span>
              <strong>{symbol || name || "Unnamed holding"}</strong>
              {!account && a && <small>{accountLabel(a.name, masks.get(a.id))}</small>}
            </span>
            <span>
              <strong>{fmt(h.value)}</strong>
              {h.gainLoss !== null && (
                <small className={tone(h.gainLoss)}>
                  <span className="sr-only">Gain or loss </span>
                  {+h.gainLoss > 0 && "+"}
                  {fmt(h.gainLoss)}
                </small>
              )}
            </span>
            <ChevronDown aria-hidden size={17} />
          </summary>
          {name && symbol && name !== symbol && <p>{name}</p>}
          <dl>
            <div>
              <dt>Units</dt>
              <dd>{h.quantity ?? "—"}</dd>
            </div>
            <div>
              <dt>Price</dt>
              <dd>{fmt(h.institutionPrice)}</dd>
            </div>
            <div>
              <dt>Cost basis</dt>
              <dd>{fmt(h.costBasis)}</dd>
            </div>
            <div>
              <dt>Portfolio weight</dt>
              <dd>{weight}</dd>
            </div>
          </dl>
          <p className={stale(h.priceDate) ? "text-alert" : undefined}>
            {h.priceDate ? "Price as of " + formatDate(h.priceDate) : "Price date unknown"}
          </p>
          {taxLots}
        </details>
      );
    }
    return (
      <tr key={h.id}>
        <td>
          <div className="font-semibold">{h.security.tickerSymbol ?? "—"}</div>
          <div className="muted max-w-[190px] truncate" title={h.security.name ?? ""}>
            {h.security.name}
          </div>
          {taxLots}
        </td>
        <td title={a?.institution ?? undefined}>{a?.name}</td>
        <td>{h.quantity ?? "—"}</td>
        <td title={h.priceDate ? "Price on " + formatDate(h.priceDate) : undefined}>
          {fmt(h.institutionPrice)}
          {stale(h.priceDate) && (
            <div className="text-xs text-alert">
              {h.priceDate ? "As of " + formatDate(h.priceDate) : "Date unknown"}
            </div>
          )}
        </td>
        <td>{fmt(h.value)}</td>
        <td>{fmt(h.costBasis)}</td>
        <td className={tone(h.gainLoss ?? "0")}>{fmt(h.gainLoss)}</td>
        <td>{weight}</td>
      </tr>
    );
  });
  return (
    <section className="holdings panel">
      <div className="row flex-wrap p-5">
        <input
          className="input"
          aria-label="Search holdings"
          placeholder="Search holdings"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="input"
          aria-label="Brokerage account"
          value={account ?? ""}
          onChange={(e) => setParams(e.target.value ? { account: e.target.value } : {})}
        >
          <option value="">All accounts</option>
          {r.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {phone
                ? accountLabel(a.name, masks.get(a.id)) + (a.institution ? " · " + a.institution : "")
                : a.institution + " · " + a.name}
            </option>
          ))}
        </select>
        <PriceEditor account={account} accounts={accounts.data ?? []} holdings={data?.holdings ?? []} />
      </div>
      {account && accounts.data?.some((a) => a.id === account && a.source === "import") && (
        <Link className="text-link mx-5 mb-4" to={"/import?account=" + account + "&edit=positions"}>
          Edit holdings and prices →
        </Link>
      )}
      {phone ? (
        positions
      ) : (
        <div className="overflow-auto">
          <table className="fin-table">
            <thead>
              <tr>
                {["Security", "Account", "Units", "Price", "Value", "Cost basis", "Gain/loss", "Weight"].map(
                  (t) => (
                    <th key={t}>{t}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>{positions}</tbody>
          </table>
        </div>
      )}
      {!rows.length && (
        <p className="muted p-5">
          {isError
            ? "Couldn’t load holdings."
            : "No positions match. Add a holdings snapshot in Import data."}
        </p>
      )}
    </section>
  );
}

function Targets({ review: r, close }: { review: PortfolioReview; close: () => void }) {
  const [rows, setRows] = useState(
    r.allocation.map((a) => ({ symbol: a.symbol, target: String(a.target ?? 0) })),
  );
  const total = rows.reduce((sum, row) => sum + Math.round(Number(row.target) * 100), 0);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async (clear: boolean) => {
      const targets = Object.fromEntries(
        rows.map((row) => [row.symbol.trim().toUpperCase(), Number(row.target)]),
      );
      if (!clear && Object.keys(targets).length !== rows.length)
        throw Error("Each ticker should appear once.");
      return api.put("/investments/targets", { targets: clear ? {} : targets });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["portfolio"] });
      close();
    },
  });
  return (
    <Modal
      open
      title="Target allocation"
      description="Set percentages across your visible accounts. A zero target gets no new contributions."
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(false);
        }}
      >
        <div className="grid gap-2">
          {rows.map((row, i) => (
            <div className="row" key={i}>
              <input
                className="input w-32"
                placeholder="Ticker"
                required
                aria-label={"Symbol " + (i + 1)}
                value={row.symbol}
                onChange={(e) =>
                  setRows(rows.map((v, j) => (i === j ? { ...v, symbol: e.target.value.toUpperCase() } : v)))
                }
              />
              <input
                className="input w-28 text-right"
                aria-label={row.symbol + " target"}
                required
                type="number"
                step=".01"
                min={0}
                max={100}
                value={row.target}
                onChange={(e) =>
                  setRows(rows.map((v, j) => (i === j ? { ...v, target: e.target.value } : v)))
                }
              />
              %
              <button
                type="button"
                aria-label={"Remove " + row.symbol}
                onClick={() => setRows(rows.filter((_, j) => i !== j))}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
        <div className="row mt-4">
          <button
            type="button"
            className="text-link"
            onClick={() => setRows([...rows, { symbol: "", target: "0" }])}
          >
            <Plus size={14} />
            Add ticker
          </button>
          <span className={total === 10000 ? "text-success" : "text-alert"}>{total / 100}% of 100%</span>
        </div>
        {save.error && (
          <p role="alert" className="mt-3 text-danger">
            {save.error.message}
          </p>
        )}
        <ModalActions>
          <button
            type="button"
            className="mr-auto text-danger"
            disabled={save.isPending}
            onClick={() => save.mutate(true)}
          >
            Clear targets
          </button>
          <ModalCancelButton>Cancel</ModalCancelButton>
          <button className="primary" disabled={total !== 10000 || save.isPending}>
            Save targets
          </button>
        </ModalActions>
      </form>
    </Modal>
  );
}

function Allocation({ review: r }: { review: PortfolioReview }) {
  const { scenario, setScenario } = useScenario();
  const recent = new Set(r.recentSales.map((s) => s.symbol));
  const eligibleLosses = [
    ...new Set([
      ...r.losses.map((l) => l.symbol),
      ...r.recentSales.flatMap((s) => (s.grossLoss && s.symbol ? [s.symbol] : [])),
    ]),
  ].filter((symbol) => r.allocation.some((a) => a.symbol === symbol && Number(a.target) > 0));
  const skip = (symbols: string[]) => setScenario({ ...scenario, skipSymbols: [...new Set(symbols)].sort() });
  const [edit, setEdit] = useState(false);
  const [input, setInput] = useState(r.contribution);
  const noTargets = r.allocation[0]?.target == null;
  const conflicts = r.allocation.filter(
    (a) =>
      Number(a.contribution) > 0 && (recent.has(a.symbol) || r.losses.some((l) => l.symbol === a.symbol)),
  );
  return (
    <section className="panel">
      <div className="row flex-wrap p-5">
        <h2>Rebalance with new money</h2>
        <button className="primary" onClick={() => setEdit(true)}>
          {noTargets ? "Set targets" : "Edit targets"}
        </button>
      </div>
      {edit && <Targets review={r} close={() => setEdit(false)} />}
      <form
        className="flex flex-wrap items-end gap-3 border-y bg-bg/30 px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          setScenario({ ...scenario, contribution: input });
        }}
      >
        <FormField label="New contribution ($)">
          <input
            className="input"
            inputMode="decimal"
            pattern="[0-9]{1,10}([.][0-9]{1,2})?"
            required
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </FormField>
        <button className="btn" disabled={noTargets}>
          Calculate
        </button>
        <p className="muted pb-2">
          {noTargets
            ? "Save targets to enable the calculator."
            : "Modeled contribution " + money(r.contribution)}
        </p>
      </form>
      {((!noTargets && eligibleLosses.length > 0) || r.skipSymbols.length > 0) && (
        <div className="grid gap-2 border-b px-5 py-4">
          <div className="row flex-wrap">
            <div>
              <h2>Exclude from new purchases</h2>
              <p className="mt-1 text-sm">Applies to this scenario only.</p>
            </div>
            {eligibleLosses.some((s) => !r.skipSymbols.includes(s)) && (
              <button className="text-link" onClick={() => skip([...r.skipSymbols, ...eligibleLosses])}>
                Skip tax-review tickers
              </button>
            )}
          </div>
          {!!r.skipSymbols.length && (
            <div className="flex flex-wrap items-center gap-2">
              {r.skipSymbols.map((symbol) => (
                <button
                  key={symbol}
                  className="inline-flex items-center gap-2 rounded-lg bg-accent/10 px-3 py-1.5 text-accent"
                  aria-label={"Include " + symbol + " again"}
                  onClick={() => skip(r.skipSymbols.filter((s) => s !== symbol))}
                >
                  {symbol}
                  <X size={13} />
                </button>
              ))}
              <button className="text-link" onClick={() => skip([])}>
                Include all
              </button>
            </div>
          )}
        </div>
      )}
      {Number(r.unassigned) > 0 && (
        <div className="mx-5 mt-4 rounded-lg bg-accent/10 px-4 py-3 text-text-secondary-strong" role="status">
          <strong>{money(r.unassigned)} unassigned cash.</strong>{" "}
          {noTargets
            ? "Save targets to model new purchases."
            : "Remaining targets cannot absorb the full deposit. The projected weights include this cash in the total."}
        </div>
      )}
      {!!conflicts.length && (
        <div className="mx-5 my-3 rounded-lg bg-alert/10 p-3 text-alert">
          This scenario buys {conflicts.map((c) => c.symbol).join(", ")}. Check recent sales and any planned
          sales at a loss for overlapping purchases.{" "}
          <Link className="text-link" to="/investments?tab=tax">
            Review lots →
          </Link>
        </div>
      )}
      <div className="divide-y sm:hidden">
        {r.allocation.map((a, i) => (
          <div className="grid gap-2 px-5 py-4" key={a.symbol}>
            <div className="row">
              <div className="min-w-0 break-words font-semibold">
                <span className="dot mr-2" style={{ background: palette[i % palette.length] }} />
                {a.symbol}
              </div>
              <strong className={Number(a.contribution) > 0 ? "text-success" : "text-text-muted"}>
                {r.skipSymbols.includes(a.symbol)
                  ? "Skipped"
                  : a.contribution !== null
                    ? "Add " + money(a.contribution)
                    : money(a.value)}
              </strong>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <span className="muted block">Current</span>
                {a.percent}%
              </div>
              <div>
                <span className="muted block">After</span>
                {a.afterPercent === null ? "—" : a.afterPercent + "%"}
              </div>
              <div>
                <span className="muted block">Target</span>
                {a.target === null ? "—" : a.target + "%"}
              </div>
            </div>
            {a.target !== null && (
              <p className="muted">
                {money(a.value)} held · {money(a.gap!)} gap
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="hidden overflow-auto sm:block">
        <table className="fin-table">
          <thead>
            <tr>
              <th>Security</th>
              <th>Value</th>
              <th>Current</th>
              <th>Target</th>
              <th>Target − current ($)</th>
              <th>Add</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {r.allocation.map((a, i) => (
              <tr key={a.symbol}>
                <td>
                  <span className="dot mr-2" style={{ background: palette[i % palette.length] }} />
                  {a.symbol}
                </td>
                <td>{money(a.value)}</td>
                <td>{a.percent}%</td>
                <td>{a.target === null ? "—" : a.target + "%"}</td>
                <td>{a.gap === null ? "—" : money(a.gap)}</td>
                <td
                  className={
                    "font-semibold " + (Number(a.contribution) > 0 ? "text-success" : "text-text-muted")
                  }
                >
                  {r.skipSymbols.includes(a.symbol)
                    ? "Skipped"
                    : a.contribution === null
                      ? "—"
                      : money(a.contribution)}
                </td>
                <td>{a.afterPercent === null ? "—" : a.afterPercent + "%"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted p-5">
        The dollar gap compares current value with target value after the deposit. Negative means overweight.
        This illustration assumes fractional purchases and ignores fees, taxes and account contribution
        limits. No orders are placed.
      </p>
    </section>
  );
}

function RecentSales({ review: r }: { review: PortfolioReview }) {
  const { scenario, setScenario } = useScenario();
  const [, setParams] = useSearchParams();
  const [all, setAll] = useState(false);
  const targets = new Set(r.allocation.filter((a) => Number(a.target) > 0).map((a) => a.symbol));
  const skip = [
    ...new Set([
      ...r.skipSymbols,
      ...r.recentSales.flatMap((sale) => (sale.symbol && targets.has(sale.symbol) ? [sale.symbol] : [])),
    ]),
  ].sort();
  return (
    <section className="panel p-5">
      <div className="row flex-wrap">
        <h2>Recent sales to check</h2>
        <Link to="/investments?tab=activity" className="text-link">
          View trades →
        </Link>
      </div>
      <p className="muted mt-2 max-w-4xl leading-relaxed">
        Taxable sales from {formatDate(r.windowStart)} through {formatDate(r.asOf)} with an estimated loss on
        at least one FIFO lot or missing trade history. Verify actual lots and purchase dates. A nearby
        purchase can include shares you sold.
      </p>
      {r.recentSales.length === 0 ? (
        <p className="mt-3 text-text-secondary-strong">No matching sales in the activity available.</p>
      ) : (
        <>
          <div className="mt-3 divide-y border-y">
            {(all ? r.recentSales : r.recentSales.slice(0, 5)).map((s) => (
              <div key={s.id} className="grid min-w-0 gap-3 py-4 sm:grid-cols-2 xl:grid-cols-3">
                <div className="min-w-0 break-words">
                  <strong>{s.symbol ?? "Unknown symbol"}</strong> · {s.account}
                  <div className="muted mt-1">
                    Sold {formatDate(s.sold)}
                    {s.unclassified ? " · Verify security type" : ""}
                  </div>
                  {s.grossLoss === null ? (
                    <p className="mt-1 text-alert">Verify proceeds and basis</p>
                  ) : (
                    <p className="mt-1 text-danger">{money(s.grossLoss)} estimated gross loss</p>
                  )}
                </div>
                <div>
                  <div className="font-medium">Check through {formatDate(s.windowEnd)}</div>
                  <p className="muted mt-1">Window begins {formatDate(s.windowStart)}</p>
                  {s.symbol &&
                    r.allocation.some((a) => a.symbol === s.symbol && Number(a.contribution) > 0) && (
                      <p className="mt-1 text-alert">Included in your contribution</p>
                    )}
                </div>
                <div className="min-w-0 break-words sm:col-span-2 xl:col-span-1">
                  {s.purchases.length ? (
                    <details>
                      <summary className="cursor-pointer font-medium text-alert">
                        {s.purchases.length === 1
                          ? "1 nearby purchase"
                          : s.purchases.length + " nearby purchases"}
                      </summary>
                      {s.purchases.map((p, i) => (
                        <p key={i} className="mt-1">
                          {p.account}
                          {p.retirement ? " · Retirement" : ""} · {formatDate(p.date)}
                        </p>
                      ))}
                    </details>
                  ) : (
                    <span className="muted">
                      {s.symbol ? "No same-ticker purchase found" : "Ticker unavailable"}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
          {r.recentSales.length > 5 && (
            <button className="text-link mt-3" onClick={() => setAll(!all)}>
              {all ? "Show fewer sales" : "View all " + r.recentSales.length + " sales"}
            </button>
          )}
          {skip.length > r.skipSymbols.length && skip.length <= 500 && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                className="btn"
                onClick={() => {
                  setScenario({ ...scenario, skipSymbols: skip });
                  setParams({ tab: "allocation" });
                }}
              >
                Exclude recent sales from contribution
              </button>
              <span className="muted">
                Includes target tickers with incomplete sale history. Keeps your other exclusions.
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function scenarioKey(row: PortfolioReview["losses"][number], index: number) {
  return JSON.stringify([row.accountId, row.symbol, row.quantity, row.acquired, row.value, row.loss, index]);
}
function TaxReview({
  review: r,
  chosen,
  setChosen,
}: {
  review: PortfolioReview;
  chosen: string[];
  setChosen: (keys: string[]) => void;
}) {
  const { scenario, setScenario } = useScenario();
  const [, setParams] = useSearchParams();
  const { data: accounts } = useAccounts();
  const qc = useQueryClient();
  const selection = r.losses.filter((row, i) => chosen.includes(scenarioKey(row, i)));
  const sum = (field: "loss" | "value" | "basis", rows = selection) =>
    rows.reduce((total, row) => total + Math.round(Number(row[field]) * 100), 0) / 100;
  const skipSymbols = [...new Set(selection.map((s) => s.symbol))].filter((symbol) =>
    /^[A-Z0-9][A-Z0-9.-]{0,15}$/.test(symbol),
  );
  const flagged = selection.filter((row) => row.purchases.length > 0);
  const planned = r.allocation.filter(
    (a) => Number(a.contribution) > 0 && selection.some((l) => l.symbol === a.symbol),
  );
  const staleCount = selection.filter((row) => stale(row.priceDate)).length;
  const { showToast } = useToast();
  const status = useMutation({
    mutationFn: ({ id, taxStatus }: { id: string; taxStatus: string }) =>
      api.patch("/accounts/" + id, { taxStatus }),
    onSuccess: async () => {
      await qc.invalidateQueries();
      showToast("Account treatment updated");
    },
  });
  return (
    <div className="grid gap-4">
      <div className="panel p-5">
        <div className="panel-title">
          <h2>Taxable losses to review</h2>
          <a
            href="https://www.irs.gov/publications/p550"
            target="_blank"
            rel="noreferrer"
            className="text-link"
          >
            IRS Publication 550 <ArrowUpRight size={14} />
          </a>
        </div>
        <p className="max-w-4xl leading-relaxed text-text-secondary-strong">
          For a hypothetical sale on {formatDate(r.asOf)}, check for purchases from{" "}
          <strong>
            {formatDate(r.windowStart)} through {formatDate(r.windowEnd)}
          </strong>
          . This screen looks for the same ticker across loaded accounts, including retirement accounts and
          recorded reinvestments.
        </p>
        <div className="mt-4 flex gap-3 rounded-lg bg-alert/8 p-3 text-[12px] leading-relaxed text-alert">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          Unrealized losses are estimates. Check substantially identical securities, options, spousal
          accounts, future buys and automatic reinvestments. Missing activity can hide a wash sale. Verify lot
          identification, holding period and adjusted basis with a tax professional.
        </div>
      </div>
      <RecentSales review={r} />
      {!!r.losses.length && (
        <section className="panel grid gap-4 p-5">
          <div className="row flex-wrap">
            <h2>Model a sale</h2>
            <div className="flex gap-4">
              <button className="text-link" onClick={() => setChosen(r.losses.map(scenarioKey))}>
                Select all
              </button>
              <button className="text-link" disabled={!chosen.length} onClick={() => setChosen([])}>
                Clear
              </button>
            </div>
          </div>
          <p className="muted">
            Select rows below to compare their reported cost and value. This scenario uses full lots or entire
            positions, with no fees, future prices or tax adjustments.
          </p>
          <div className="grid grid-cols-2 gap-4 border-y py-4 lg:grid-cols-4" aria-live="polite">
            <div>
              <p className="muted">Selected</p>
              <strong className="text-xl">
                {selection.length} of {r.losses.length}
              </strong>
            </div>
            <div>
              <p className="muted">Cost basis</p>
              <strong className="text-xl">{money(sum("basis"))}</strong>
            </div>
            <div>
              <p className="muted">Reported value</p>
              <strong className="text-xl">{money(sum("value"))}</strong>
            </div>
            <div>
              <p className="muted">Gross loss</p>
              <strong className="text-xl text-danger" data-testid="scenario-loss">
                {money(sum("loss"))}
              </strong>
            </div>
          </div>
          {!!selection.length && (
            <>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-text-secondary-strong">
                {(["short", "long", "unknown"] as const).map((term, i) => (
                  <span key={term}>
                    {["Short term", "Long term", "Unknown term"][i]}{" "}
                    <strong>
                      {money(
                        sum(
                          "loss",
                          selection.filter((s) => s.term === term),
                        ),
                      )}
                    </strong>
                  </span>
                ))}
              </div>
              <div className="rounded-lg border border-alert/30 bg-alert/5 p-3 text-alert">
                {flagged.length
                  ? money(sum("loss", flagged)) + " in selected losses has nearby same-ticker purchases."
                  : "No nearby same-ticker purchases found for these rows."}
                {staleCount > 0 && " Check " + staleCount + " missing or stale prices."}
                {!!planned.length &&
                  " Your contribution scenario also buys " +
                    planned.map((a) => a.symbol).join(", ") +
                    "."}{" "}
                Gross losses can differ from deductible losses. No orders will be placed.
              </div>
              {!!skipSymbols.length && skipSymbols.length <= 500 && (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    className="btn"
                    onClick={() => {
                      setScenario({ ...scenario, skipSymbols: skipSymbols.sort() });
                      setParams({ tab: "allocation" });
                    }}
                  >
                    Model contribution without selected tickers
                  </button>
                  <span className="muted">
                    Replaces the exclusions in your current scenario. No sale is assumed.
                  </span>
                </div>
              )}
            </>
          )}
        </section>
      )}
      <section className="panel overflow-auto">
        <table className="fin-table">
          <thead>
            <tr>
              {["Position", "Units", "Acquired", "Term", "Unrealized loss", "Nearby purchases"].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.losses.map((l, i) => (
              <tr key={scenarioKey(l, i)} className={chosen.includes(scenarioKey(l, i)) ? "bg-accent/5" : ""}>
                <td>
                  <label className="flex cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={"Model " + l.symbol + " " + l.scope + " " + (i + 1)}
                      checked={chosen.includes(scenarioKey(l, i))}
                      onChange={(e) =>
                        setChosen(
                          e.target.checked
                            ? [...chosen, scenarioKey(l, i)]
                            : chosen.filter((k) => k !== scenarioKey(l, i)),
                        )
                      }
                    />
                    <span>
                      <strong>{l.symbol}</strong> · {l.scope}
                      <span className="muted block">{l.account}</span>
                    </span>
                  </label>
                </td>
                <td>{l.quantity}</td>
                <td>{l.acquired ? formatDate(l.acquired) : "Unknown"}</td>
                <td className="capitalize">{l.term}</td>
                <td className="text-danger">
                  −{money(l.loss)}
                  <div className={stale(l.priceDate) ? "text-[11px] text-alert" : "muted"}>
                    {l.priceDate ?? "Price date unknown"}
                  </div>
                </td>
                <td>
                  {l.purchases.length ? (
                    l.purchases.map((p, j) => (
                      <p className="text-alert" key={j}>
                        {p.account} · {p.date}
                        {p.retirement ? " · Retirement" : ""}
                      </p>
                    ))
                  ) : (
                    <span className="text-text-muted">None found · verify</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!r.losses.length && (
          <p className="muted px-5 pt-5">No taxable losses found in the positions assessed.</p>
        )}
        <p className="muted p-5">
          {r.incompleteLots} taxable positions with incomplete lots · {r.unknownBasis} positions missing basis
          · {r.unclassified} unclassified accounts · {r.hidden} hidden investment accounts. Position estimates
          can mask individual lot losses.
        </p>
      </section>
      <section className="panel p-5">
        <h2>Account treatment</h2>
        <p className="muted my-2">
          Only taxable long stock and fund holdings are reviewed. Retirement subtypes are excluded
          automatically.
        </p>
        {r.accounts.map((a) => {
          const subtype = accounts?.find((ac) => ac.id === a.id)?.subtype ?? "";
          return (
            <div className="row border-t py-3" key={a.id}>
              {a.name}
              <select
                className="input"
                aria-label={a.name + " treatment"}
                disabled={
                  status.isPending ||
                  /roth|ira|401|403|457|pension|retirement|non-taxable|529|hsa|keogh|thrift/i.test(subtype)
                }
                value={a.status}
                onChange={(e) => status.mutate({ id: a.id, taxStatus: e.target.value })}
              >
                <option value="unknown">Unknown</option>
                <option value="retirement">Tax-advantaged</option>
                <option value="taxable">Taxable</option>
              </select>
            </div>
          );
        })}
        {status.error && <p className="text-danger">{status.error.message}</p>}
      </section>
    </div>
  );
}

function Activity({ review: r }: { review: PortfolioReview }) {
  const [params, setParams] = useSearchParams();
  const [offset, setOffset] = useState(0);
  const [account, setAccount] = useState(params.get("account") ?? "");
  const [ticker, setTicker] = useState("");
  const [start, setStart] = useState(params.get("start") ?? "");
  const [end, setEnd] = useState(params.get("end") ?? "");
  const { data: accounts } = useAccounts();
  const id = params.get("id") ?? undefined;
  const client = useQueryClient();
  const { showToast } = useToast();
  const editable = (accounts ?? []).filter(
    (a) => a.source === "import" && a.type === "investment" && !a.isHidden,
  );
  const selected = account ? editable.find((a) => a.id === account) : editable[0];
  const { data, isError, isLoading } = useInvestmentTransactions({
    limit: 25,
    offset,
    id,
    ticker: ticker || undefined,
    accountId: account || undefined,
    startDate: start || undefined,
    endDate: end || undefined,
  });
  const remove = useMutation({
    mutationFn: ({ accountId, id }: { accountId: string; id: string }) =>
      api.delete("/imports/" + accountId + "/activity/" + id),
    onSuccess: async () => {
      if (id) setParams({ tab: "activity" });
      setOffset(0);
      await client.invalidateQueries();
      showToast("Activity removed.");
    },
  });
  return (
    <section className="panel">
      <div className="p-5">
        <div className="row flex-wrap">
          <h2>
            {r.realized.year} estimated realized gain/loss ·{" "}
            {r.realized.matched ? gain(r.realized.estimated) : "—"}
          </h2>
          {selected && (
            <Link className="btn" to={"/import?edit=trade&account=" + selected.id}>
              <Plus size={14} />
              Record activity
            </Link>
          )}
        </div>
        <p className="muted mt-2">
          {r.realized.matched} matched taxable sales · {r.realized.unmatched} unmatched. This full-year
          estimate uses available FIFO history across taxable accounts and stays fixed when filtering. Earlier
          lots, adjustments and wash sales may be missing. Use broker records for filing.
        </p>
        {id ? (
          <Link to="/investments?tab=activity" className="text-link mt-4">
            All activity →
          </Link>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" onChange={() => setOffset(0)}>
            <FormField label="Account">
              <select className="input min-w-0" value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">All accounts</option>
                {r.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Ticker">
              <input
                className="input"
                placeholder="All symbols"
                maxLength={16}
                value={ticker}
                onChange={(e) => setTicker(e.target.value.toUpperCase().replace(/[^A-Z0-9.-]/g, ""))}
              />
            </FormField>
            <FormField label="From">
              <input
                className="input min-w-0"
                type="date"
                value={start}
                max={end || undefined}
                onChange={(e) => setStart(e.target.value)}
              />
            </FormField>
            <FormField label="To">
              <input
                className="input min-w-0"
                type="date"
                value={end}
                min={start || undefined}
                onChange={(e) => setEnd(e.target.value)}
              />
            </FormField>
          </div>
        )}
        {remove.error && (
          <p role="alert" className="mt-2 text-danger">
            {remove.error.message}
          </p>
        )}
      </div>
      <div className="overflow-auto">
        <table className="fin-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Activity</th>
              <th>Account</th>
              <th>Units</th>
              <th>Cash movement</th>
              {!!editable.length && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {data?.transactions.map((t) => (
              <tr key={t.id}>
                <td>{formatDate(t.date)}</td>
                <td>
                  {t.name}
                  <div className="muted">
                    {t.security?.tickerSymbol && t.security.tickerSymbol + " · "}
                    {t.subtype ?? t.type}
                  </div>
                </td>
                <td>{r.accounts.find((a) => a.id === t.accountId)?.name}</td>
                <td>{t.quantity ?? "—"}</td>
                <td>{t.amount === null ? "Unknown" : formatMoney(-Number(t.amount), t.currency)}</td>
                {!!editable.length && (
                  <td>
                    {editable.some((a) => a.id === t.accountId) && (
                      <button
                        className="text-danger"
                        disabled={remove.isPending}
                        onClick={() => {
                          if (
                            confirm("Remove this imported activity? Holdings and balance will stay the same.")
                          )
                            remove.mutate(t);
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data?.total && !isLoading && (
        <p className="muted px-5 py-3">
          {isError ? "Check the date range and try again." : "No matching investment activity."}
        </p>
      )}
      <div className="row flex-wrap border-t p-4">
        <button className="btn" disabled={!offset} onClick={() => setOffset(offset - 25)}>
          Previous
        </button>
        <p className="muted">
          {isError
            ? "Couldn’t load activity"
            : (data?.total ?? 0) + (data?.total === 1 ? " transaction" : " transactions")}
        </p>
        <button
          className="btn"
          disabled={offset + 25 >= (data?.total ?? 0)}
          onClick={() => setOffset(offset + 25)}
        >
          Next
        </button>
      </div>
    </section>
  );
}

export function InvestmentsRoute() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "holdings";
  const [chosen, setChosen] = useState<string[]>([]);
  const { scenario } = useScenario();
  const { data: r, isError, refetch } = usePortfolio(scenario.contribution, scenario.skipSymbols);
  if (import.meta.env.MODE === "ios" && tab === "ask") return <AskRoute scope="portfolio" />;
  return (
    <div>
      <div className="heading">
        <h1>Investments</h1>
        <div className="flex gap-2">
          <Link className="btn" to="/import">
            <FileUp size={15} />
            Import
          </Link>
          <button className="primary" onClick={() => setParams({ tab: "ask" })}>
            <Sparkles size={15} />
            Ask portfolio
          </button>
        </div>
      </div>
      {r && tab === "holdings" && <Summary review={r} />}
      <InvestmentNavigation tab={tab} select={(key) => setParams({ tab: key })} />
      {tab === "ask" ? (
        <Chat scope="portfolio" />
      ) : isError ? (
        <button className="btn" onClick={() => refetch()}>
          Couldn’t load portfolio · Retry
        </button>
      ) : !r ? (
        <div className="panel h-60 animate-pulse" />
      ) : tab === "returns" ? (
        <Returns review={r} />
      ) : tab === "allocation" ? (
        <Allocation review={r} />
      ) : tab === "tax" ? (
        <TaxReview review={r} chosen={chosen} setChosen={setChosen} />
      ) : tab === "activity" ? (
        <Activity review={r} />
      ) : (
        <Holdings review={r} />
      )}
    </div>
  );
}
