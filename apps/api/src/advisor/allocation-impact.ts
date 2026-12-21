import { type HoldingDto, type PortfolioReview } from "@fin/shared";
import { D, sum, type optimize } from "./calculations";

// These are direct ticker exposures only. Do not infer fund holdings or the
// tax treatment of an account where the hypothetical purchase might land.
export function allocationImpact(
  result: ReturnType<typeof optimize>,
  review: PortfolioReview,
  holdings: HoldingDto[],
) {
  const tickers = (securities: HoldingDto[]) =>
    new Set(
      securities.flatMap((h) => (h.security.tickerSymbol ? [h.security.tickerSymbol.toUpperCase()] : [])),
    );
  const stocks = tickers(
    holdings.filter(
      (h) =>
        ["stock", "equity"].includes(h.security.type?.toLowerCase() ?? "") && !h.security.isCashEquivalent,
    ),
  );
  const cash = tickers(
    holdings.filter((h) => h.security.isCashEquivalent || h.security.type?.toLowerCase() === "cash"),
  );
  const classified = tickers(holdings.filter((h) => !!h.security.type || h.security.isCashEquivalent));
  const losses = new Set([
    ...review.losses.map((l) => l.symbol),
    ...review.recentSales.flatMap((s) =>
      s.grossLoss !== null && new D(s.grossLoss).gt(0) && s.symbol ? [s.symbol] : [],
    ),
  ]);
  const pct = (v: InstanceType<typeof D>) =>
    result.after.gt(0) ? v.div(result.after).times(100).toFixed(2) : "0.00";
  function measure(mode: "standard" | "assigned") {
    const values = result.items.map((i) => ({
      symbol: i.symbol,
      added: i[mode],
      value: i.value.plus(i[mode]),
    }));
    const direct = values.filter((i) => stocks.has(i.symbol)).sort((a, b) => b.value.cmp(a.value));
    const unclassified = values.filter((i) => i.added.gt(0) && !classified.has(i.symbol));
    const overlapping = values.filter((i) => i.added.gt(0) && losses.has(i.symbol));
    const noncash = values.filter((i) => !cash.has(i.symbol) && i.symbol !== "CASH");
    return {
      largest: direct[0] ? { symbol: direct[0].symbol, percentage: pct(direct[0].value) } : undefined,
      equity: pct(sum(direct.map((i) => i.value))),
      unclassified: unclassified.map((i) => i.symbol),
      overlap: sum(overlapping.map((i) => i.added)),
      symbols: overlapping.map((i) => i.symbol),
      addedRisk: sum(noncash.map((i) => i.added)),
    };
  }
  return { standard: measure("standard"), optimized: measure("assigned") };
}
