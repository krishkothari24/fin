import { BadRequestException } from "@nestjs/common";
import { Prisma, Account, Holding, Security, InvestmentTransaction } from "@prisma/client";
import { AllocationRow, LossReview, PortfolioReview } from "@fin/shared";
import { plusDays, today } from "../calendar";
import { z } from "zod";

const D = Prisma.Decimal;
const zero = new D(0);
type AccountRow = Account & { item: { institutionName: string | null } };
type Position = Holding & { security: Security };
type Trade = InvestmentTransaction & { security: Security | null };

export function taxStatus(account: Pick<Account, "subtype" | "taxStatus">) {
  const kind = (account.subtype ?? "").toLowerCase();
  if (/roth|ira|401|403|457|pension|retirement|non-taxable|529|hsa|keogh|thrift/.test(kind))
    return "retirement";
  return account.taxStatus ?? (kind === "brokerage" ? "taxable" : "unknown");
}
export const targetSchema = z
  .record(z.string().regex(/^[A-Z0-9][A-Z0-9.\-]{0,15}$/), z.number().min(0).max(100))
  .refine((targets) => {
    const values = Object.values(targets);
    return (
      values.length <= 500 &&
      (!values.length || values.reduce((v, n) => v.plus(n), zero).eq(100)) &&
      values.every((v) => new D(v).decimalPlaces() <= 2)
    );
  });
export function parseTargets(raw: unknown) {
  const result = targetSchema.safeParse(raw);
  if (!result.success)
    throw new BadRequestException(
      "Use valid tickers and percentages with up to two decimals adding to 100%.",
    );
  return result.data;
}

function pct(value: Prisma.Decimal, total: Prisma.Decimal) {
  return total.gt(0) ? value.div(total).times(100).toDecimalPlaces(2).toNumber() : 0;
}

/** Allocate whole cents in proportion to positive post-deposit deficits.
 * Largest remainders get the spare cents, with no sales required. */
export function allocate(
  values: Map<string, Prisma.Decimal>,
  targets: Record<string, number>,
  cash: Prisma.Decimal,
  skipped: ReadonlySet<string> = new Set(),
): AllocationRow[] {
  const total = [...values.values()].reduce((v, n) => v.plus(n), zero);
  const configured = Object.keys(targets).length > 0;
  const rows = [...new Set([...values.keys(), ...Object.keys(targets)])].sort().map((symbol) => {
    const value = values.get(symbol) ?? zero;
    const target = Object.hasOwn(targets, symbol) ? targets[symbol] : 0;
    const gap = total.plus(cash).times(target).div(100).minus(value);
    return {
      symbol,
      value,
      target,
      gap,
      deficit: skipped.has(symbol) ? zero : D.max(gap, 0),
      cents: zero,
      fraction: zero,
    };
  });
  const deficit = rows.reduce((v, r) => v.plus(r.deficit), zero);
  if (configured && cash.gt(0) && deficit.gt(0)) {
    // With exclusions there may be less eligible shortfall than new money.
    // Keep the remainder as unassigned cash instead of buying above target.
    const available = skipped.size ? D.min(cash.times(100), deficit.times(100).floor()) : cash.times(100);
    let left = available;
    for (const row of rows) {
      const exact = available.times(row.deficit).div(deficit);
      row.cents = exact.floor();
      row.fraction = exact.minus(row.cents);
      left = left.minus(row.cents);
    }
    rows.sort((a, b) => b.fraction.comparedTo(a.fraction));
    for (let i = 0; i < left.toNumber(); i++) rows[i].cents = rows[i].cents.plus(1);
  }
  return rows
    .sort((a, b) => b.value.comparedTo(a.value))
    .map((r) => ({
      symbol: r.symbol,
      value: r.value.toString(),
      percent: pct(r.value, total),
      target: configured ? r.target : null,
      gap: configured ? r.gap.toFixed(2) : null,
      contribution: configured ? r.cents.div(100).toFixed(2) : null,
      afterPercent:
        configured && total.plus(cash).gt(0) ? pct(r.value.plus(r.cents.div(100)), total.plus(cash)) : null,
    }));
}

const decimal = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/)
  .nullable();
const lotsSchema = z.array(
  z.object({
    acquired: z.iso.date().nullable(),
    quantity: decimal,
    basis: decimal,
    value: decimal,
    short: z.boolean(),
  }),
);
export function lotsFor(position: Pick<Holding,"taxLots">) {
  return lotsSchema.safeParse(position.taxLots).data ?? [];
}
export function term(acquired: string | null, asOf: string): LossReview["term"] {
  if (!acquired || acquired > asOf) return "unknown";
  const anniversary = String(Number(acquired.slice(0, 4)) + 1) + acquired.slice(4);
  return asOf > anniversary ? "long" : "short";
}
function add(m: Map<string, Prisma.Decimal>, key: string, n: Prisma.Decimal) {
  m.set(key, (m.get(key) ?? zero).plus(n));
}
function symbolOf(security: Security) {
  return security.tickerSymbol?.toUpperCase() || security.name || "Unidentified";
}
function stockOrFund(s: Security) {
  return (
    !s.isCashEquivalent &&
    ["etf", "equity", "stock", "mutual fund", "fund"].includes(s.type?.toLowerCase() ?? "")
  );
}

export function analyzePortfolio(
  accounts: AccountRow[],
  holdings: Position[],
  trades: Trade[],
  targets: Record<string, number>,
  cash: Prisma.Decimal,
  asOf = today(),
  skip: readonly string[] | "losses" = [],
): PortfolioReview {
  const windowStart = plusDays(asOf, -30),
    windowEnd = plusDays(asOf, 30);
  // A sale 30 days ago also needs the purchases 30 days before that sale.
  const earliest = plusDays(windowStart, -30);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const visible = accounts.filter((a) => !a.isHidden);
  const purchases = new Map<string, Map<string, LossReview["purchases"][number]>>();
  const register = (s: Security | null, accountId: string, date?: string | null) => {
    const account = byId.get(accountId);
    if (!s || !account || !date || date < earliest || date > windowEnd) return;
    const key = s.tickerSymbol?.toUpperCase() || s.id;
    const matches = purchases.get(key) ?? new Map();
    matches.set(accountId + date, {
      date,
      account: account.isHidden ? "Hidden account" : account.name,
      retirement: taxStatus(account) === "retirement",
    });
    purchases.set(key, matches);
  };
  for (const t of trades)
    if (t.type === "buy" || /reinvest/i.test(t.subtype ?? ""))
      register(t.security, t.accountId, t.date.toISOString().slice(0, 10));
  for (const h of holdings)
    for (const lot of lotsFor(h)) if (!lot.short) register(h.security, h.accountId, lot.acquired);
  function nearby(s: Security, start: string, end: string) {
    return [...(purchases.get(s.tickerSymbol?.toUpperCase() || s.id)?.values() ?? [])]
      .filter((p) => p.date >= start && p.date <= end)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  // Include fully exited securities, even when there is no remaining holding.
  // Each sale has its own calendar window, independent of the tax year.
  const recentSales: PortfolioReview["recentSales"] = [];
  const realized = estimateSales(
    new Set(visible.filter((a) => taxStatus(a) === "taxable").map((a) => a.id)),
    trades,
    asOf.slice(0, 4) + "-01-01",
    asOf,
    (trade, grossLoss) => {
      const sold = trade.date.toISOString().slice(0, 10);
      if (sold < windowStart || grossLoss?.lt("0.005")) return;
      const s = trade.security;
      // A ticker imported only through Activity has no position snapshot to
      // classify it. Keep the timing warning and ask the user to verify type.
      const unclassified = !s?.type || ["other", "unknown"].includes(s.type.toLowerCase());
      if (s && (s.isCashEquivalent || (!unclassified && !stockOrFund(s)))) return;
      const start = plusDays(sold, -30),
        end = plusDays(sold, 30);
      recentSales.push({
        id: trade.id,
        account: byId.get(trade.accountId)!.name,
        symbol: s?.tickerSymbol?.toUpperCase() || null,
        unclassified,
        sold,
        windowStart: start,
        windowEnd: end,
        grossLoss: grossLoss?.toFixed(2) ?? null,
        purchases: s ? nearby(s, start, end) : [],
      });
    },
  );
  recentSales.sort((a, b) => a.windowEnd.localeCompare(b.windowEnd));
  const values = new Map<string, Prisma.Decimal>(),
    types = new Map<string, Prisma.Decimal>();
  const accountValues = new Map<string, Prisma.Decimal>(),
    accountGains = new Map<string, Prisma.Decimal>();
  let total = zero,
    gain = zero,
    excluded = 0,
    unknownBasis = 0,
    incompleteLots = 0;
  const losses: LossReview[] = [];
  for (const h of holdings) {
    const account = byId.get(h.accountId);
    if (!account || account.isHidden) continue;
    const s = h.security,
      value = h.institutionValue,
      symbol = symbolOf(s);
    if (h.currency !== "USD" || value == null || value.lt(0) || h.quantity === null || h.quantity.lt(0)) {
      excluded++;
      continue;
    }
    total = total.plus(value);
    add(values, symbol, value);
    add(types, s.isCashEquivalent ? "cash" : (s.type ?? "other"), value);
    add(accountValues, account.id, value);
    const change = h.costBasis === null ? null : value.minus(h.costBasis);
    if (change === null) unknownBasis++;
    else {
      gain = gain.plus(change);
      add(accountGains, account.id, change);
    }
    if (taxStatus(account) !== "taxable" || h.quantity.lte(0) || !stockOrFund(s)) continue;
    const push = (
      loss: Prisma.Decimal,
      lotValue: Prisma.Decimal,
      quantity: string,
      acquired: string | null,
      scope: "lot" | "position",
    ) => {
      if (loss.lt("0.005")) return;
      losses.push({
        symbol,
        quantity,
        acquired,
        value: lotValue.toFixed(2),
        basis: lotValue.plus(loss).toFixed(2),
        account: account.name,
        accountId: account.id,
        loss: loss.toFixed(2),
        scope,
        priceDate: h.institutionPriceAsOf?.toISOString().slice(0, 10) ?? null,
        term: term(acquired, asOf),
        purchases: nearby(s, windowStart, windowEnd),
      });
    };
    const lots = lotsFor(h);
    const complete =
      lots.length > 0 &&
      lots.every(
        (l) => !l.short && l.quantity && new D(l.quantity).gt(0) && l.basis !== null && new D(l.basis).gte(0),
      ) &&
      lots.reduce((sum, l) => sum.plus(l.quantity!), zero).eq(h.quantity) &&
      (!h.costBasis ||
        lots
          .reduce((sum, l) => sum.plus(l.basis!), zero)
          .minus(h.costBasis)
          .abs()
          .lte("0.01"));
    if (!complete) {
      incompleteLots++;
      if (change) push(change.negated(), value, h.quantity.toString(), null, "position");
    } else {
      for (const lot of lots) {
        const lotValue = value.times(lot.quantity!).div(h.quantity);
        push(new D(lot.basis!).minus(lotValue), lotValue, lot.quantity!, lot.acquired, "lot");
      }
    }
  }
  const skipped = new Set(
    skip === "losses"
      ? [
          ...losses.map((l) => l.symbol),
          ...recentSales.flatMap((s) => (s.grossLoss && s.symbol ? [s.symbol] : [])),
        ].filter((s) => Object.hasOwn(targets, s))
      : skip,
  );
  const allocation = allocate(values, targets, cash, skipped);
  const assigned = allocation.reduce((v, r) => v.plus(r.contribution ?? 0), zero);
  return {
    asOf,
    windowStart,
    windowEnd,
    total: total.toString(),
    gain: gain.toString(),
    excluded,
    unknownBasis,
    incompleteLots,
    hidden: accounts.length - visible.length,
    unclassified: visible.filter((a) => taxStatus(a) === "unknown").length,
    allocation,
    skipSymbols: [...skipped].sort(),
    unassigned: cash.minus(assigned).toFixed(2),
    contribution: cash.toString(),
    types: [...types]
      .map(([name, value]) => ({ name, value: value.toString(), percent: pct(value, total) }))
      .sort((a, b) => b.percent - a.percent),
    accounts: visible.map((a) => ({
      id: a.id,
      name: a.name,
      subtype: a.subtype,
      institution: a.item.institutionName ?? "Investment",
      status: taxStatus(a),
      value: (accountValues.get(a.id) ?? zero).toString(),
      gain: (accountGains.get(a.id) ?? zero).toString(),
      balance: a.currency === "USD" ? (a.currentBalance?.toString() ?? null) : null,
    })),
    losses: losses.sort((a, b) => new D(b.loss).comparedTo(a.loss)),
    recentSales,
    realized: { year: Number(asOf.slice(0, 4)), ...realized },
  };
}

/** Illustrative FIFO only. Missing inventory invalidates later estimates for
 * that security, rather than synthesizing a zero-cost lot. */
export function estimateSales<T extends InvestmentTransaction>(
  taxable: Set<string>,
  trades: T[],
  start: string,
  end: string,
  onSale?: (trade: T, grossLoss: Prisma.Decimal | null) => void,
) {
  const lots = new Map<string, Array<{ qty: Prisma.Decimal; unit: Prisma.Decimal }>>();
  const uncertain = new Set<string>();
  let matched = 0,
    unmatched = 0,
    estimated = zero;
  for (const t of trades) {
    if (!taxable.has(t.accountId)) continue;
    const date = t.date.toISOString().slice(0, 10);
    if (date > end) continue;
    if (!t.securityId) {
      if (t.type === "sell") {
        onSale?.(t, null);
        if (date >= start) unmatched++;
      }
      continue;
    }
    const key = t.accountId + t.securityId;
    const inventory = lots.get(key) ?? [];
    if (
      ["transfer", "cancel"].includes(t.type) ||
      t.currency !== "USD" ||
      /split|merger|spinoff|spin off|return of capital|conversion/i.test(t.subtype ?? "")
    )
      uncertain.add(key);
    if (!["buy", "sell"].includes(t.type)) continue;
    const qty = t.quantity?.abs() ?? zero;
    const proceeds = t.amount?.abs();
    if (!qty.gt(0) || !proceeds?.gt(0)) uncertain.add(key);
    if (t.type === "buy") {
      if (proceeds && !uncertain.has(key)) inventory.push({ qty, unit: proceeds.div(qty) });
      lots.set(key, inventory);
      continue;
    }
    let grossLoss = zero;
    const proceedsPerShare = qty.gt(0) ? proceeds?.div(qty) : undefined;
    let remaining = qty,
      basis = zero;
    while (inventory.length && remaining.gt(0)) {
      const lot = inventory[0],
        take = D.min(remaining, lot.qty);
      basis = basis.plus(take.times(lot.unit));
      // A net gain can include a loss on a higher-basis lot in the same order.
      if (proceedsPerShare && lot.unit.gt(proceedsPerShare))
        grossLoss = grossLoss.plus(take.times(lot.unit.minus(proceedsPerShare)));
      lot.qty = lot.qty.minus(take);
      remaining = remaining.minus(take);
      if (!lot.qty.gt(0)) inventory.shift();
    }
    if (remaining.gt(0)) uncertain.add(key);
    onSale?.(t, uncertain.has(key) ? null : grossLoss);
    if (date < start) continue;
    if (!proceeds || uncertain.has(key)) unmatched++;
    else {
      matched++;
      estimated = estimated.plus(proceeds.minus(basis));
    }
  }
  return { estimated: estimated.toFixed(2), matched, unmatched };
}
