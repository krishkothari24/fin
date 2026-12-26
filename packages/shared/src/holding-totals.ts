import Decimal from "decimal.js";
import type { HoldingDto, HoldingsResponse } from "./index";

const D = Decimal.clone({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

/** Total eligible USD positions. Gains include only positions with a known basis. */
export function holdingTotals(
  holdings: ReadonlyArray<Pick<HoldingDto, "value" | "quantity" | "costBasis" | "currency">>,
): HoldingsResponse["totals"] {
  let value = new D(0);
  let costBasis = new D(0);
  let gainLoss = new D(0);
  let unknownBasis = 0;
  let excluded = 0;
  for (const holding of holdings) {
    if (
      holding.currency !== "USD" || holding.value == null || new D(holding.value).lt(0) ||
      holding.quantity == null || new D(holding.quantity).lt(0)
    ) {
      excluded++;
      continue;
    }
    const marketValue = new D(holding.value);
    value = value.plus(marketValue);
    if (holding.costBasis == null) {
      unknownBasis++;
      continue;
    }
    costBasis = costBasis.plus(holding.costBasis);
    gainLoss = gainLoss.plus(marketValue.minus(holding.costBasis));
  }
  return {
    value: value.toString(), costBasis: costBasis.toString(), gainLoss: gainLoss.toString(),
    unknownBasis, excluded, currency: "USD",
  };
}
