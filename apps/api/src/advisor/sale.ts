import type { AdvisorPreferences, AnswerBody, ChatPlan, PortfolioReview } from "@fin/shared";
import { Holding, Security } from "@prisma/client";
import { lotsFor, term } from "../investments/portfolio";
import { cash, D, sum } from "./calculations";

const tax = "/investments?tab=tax";
const prompt = ["Review tax losses", "Check recent wash-sale windows", "Show my brokerage holdings"];
type Position = Holding & { security: Security };
export function sale(
  plan: ChatPlan,
  positions: Position[],
  review: PortfolioReview,
  prefs: AdvisorPreferences,
): AnswerBody {
  const stop = (answer: string): AnswerBody => ({
    answer,
    evidence: [{ title: "Review positions", label: "Tax treatment and lots", value: "Open", href: tax }],
    followUps: prompt,
  });
  if (plan.clarify === "rates" || (plan.rate !== undefined && plan.rate < 0))
    return stop(
      "Use one illustrative tax rate from 0% to 100%, or set separate short- and long-term rates in Memory.",
    );
  if (
    plan.clarify === "sale" ||
    [plan.shares, plan.amount, plan.salePercent, plan.saleAll].filter((v) => v !== undefined && v !== false)
      .length !== 1
  )
    return stop(
      "How much should I model? Specify a share count, dollar proceeds, percentage of the position or all shares. The calculation uses the recorded price.",
    );
  if (!plan.term) return stop("Which ticker should I model? Include a share count for a partial sale.");
  if (plan.account && ["roth", "retirement"].includes(plan.account))
    return stop("The taxable sale model excludes retirement accounts. Choose a taxable position.");
  const accounts = review.accounts.filter(
    (a) =>
      a.status === "taxable" &&
      (!plan.account ||
        plan.account === "brokerage" ||
        [a.name, a.institution].join(" ").toLowerCase().includes(plan.account.toLowerCase())),
  );
  const eligible = positions.filter(
    (h) =>
      accounts.some((a) => a.id === h.accountId) &&
      h.security.tickerSymbol?.toUpperCase() === plan.term &&
      h.currency === "USD" &&
      h.quantity?.gt(0) &&
      h.institutionValue?.gt(0) &&
      ["equity", "etf", "stock", "fund", "mutual fund"].includes(h.security.type?.toLowerCase() ?? "") &&
      !h.security.isCashEquivalent,
  );
  if (!eligible.length)
    return stop(
      "No visible, priced taxable USD position matches " + plan.term + ". Check the ticker and account type.",
    );
  if (eligible.length > 1)
    return stop(
      "This ticker is held in several taxable accounts. Review the lots in one account before modeling a sale.",
    );
  const h = eligible[0],
    symbol = plan.term;
  const quantity = h.quantity!,
    price = h.institutionValue!.div(quantity);
  if (plan.amount && new D(plan.amount).gt(h.institutionValue!))
    return stop(
      "The requested proceeds exceed the recorded position value of " + cash(h.institutionValue!) + ".",
    );
  const requested = plan.shares
    ? new D(plan.shares)
    : plan.saleAll
      ? quantity
      : plan.salePercent !== undefined
        ? quantity.times(plan.salePercent).div(100).toDecimalPlaces(6, D.ROUND_DOWN)
        : quantity.times(plan.amount!).div(h.institutionValue!).toDecimalPlaces(6, D.ROUND_DOWN);
  if (requested.lte(0) || requested.gt(quantity))
    return stop("Enter a positive share count up to the recorded " + quantity + " shares of " + symbol + ".");
  const lots = lotsFor(h);
  if (
    !lots.length ||
    lots.some(
      (l) =>
        l.short ||
        !l.acquired ||
        l.acquired > review.asOf ||
        !l.quantity ||
        !l.basis ||
        new D(l.basis).lt(0) ||
        new D(l.quantity).lte(0),
    ) ||
    !sum(lots.map((l) => l.quantity!)).eq(quantity) ||
    (h.costBasis &&
      sum(lots.map((l) => l.basis!))
        .minus(h.costBasis)
        .abs()
        .gt("0.01"))
  ) {
    if (!h.costBasis || h.costBasis.lt(0) || !requested.eq(quantity))
      return stop("I need complete purchase lots and cost basis before estimating this sale.");
    return {
      answer:
        "Selling all " +
        symbol +
        " at the recorded value would give a pre-adjustment gain/loss of " +
        cash(h.institutionValue!.minus(h.costBasis)) +
        ".",
      detail: "Position-level basis only. Missing purchase history prevents a lot or tax estimate.",
      evidence: [{ title: symbol, label: "Recorded cost basis", value: cash(h.costBasis), href: tax }],
      followUps: prompt,
    };
  }
  const basisPer = (l: (typeof lots)[number]) => new D(l.basis!).div(l.quantity!);
  const simulate = (method: "FIFO" | "High basis") => {
    const ordered = [...lots].sort((a, b) =>
      method === "FIFO" ? a.acquired!.localeCompare(b.acquired!) : basisPer(b).cmp(basisPer(a)),
    );
    let remaining = requested,
      short = new D(0),
      long = new D(0),
      loss = new D(0),
      unknown = new D(0);
    const parts = [];
    for (const l of ordered) {
      if (remaining.lte(0)) break;
      const qty = D.min(l.quantity!, remaining);
      const gain = price.minus(basisPer(l)).mul(qty);
      if (gain.lt(0)) loss = loss.minus(gain);
      const held = term(l.acquired, review.asOf);
      if (held === "long") long = long.plus(gain);
      else if (held === "short") short = short.plus(gain);
      else unknown = unknown.plus(gain);
      remaining = remaining.minus(qty);
      parts.push({ qty, gain, held, acquired: l.acquired });
    }
    const s = plan.rate ?? prefs.shortTermRate,
      l = plan.rate ?? prefs.longTermRate;
    // Rates are supplied explicitly. Never credit losses or infer deductibility,
    // net gains across holding periods or assume the user's marginal bracket.
    const canEstimate =
      parts.every((p) => p.held !== "unknown") &&
      (!short.gt(0) || s !== null) &&
      (!long.gt(0) || l !== null) &&
      (s ?? 0) >= 0 &&
      (l ?? 0) >= 0;
    const charge = canEstimate
      ? D.max(short, 0)
          .times(s ?? 0)
          .plus(D.max(long, 0).times(l ?? 0))
          .div(100)
      : null;
    return { method, parts, short, long, loss, unknown, total: short.plus(long).plus(unknown), charge };
  };
  const first = simulate("FIFO"),
    specific = simulate("High basis");
  const alternatives = requested.lt(quantity) && lots.length > 1 ? [first, specific] : [first];
  const risk = review.losses.filter((l) => l.symbol === symbol).flatMap((l) => l.purchases);
  const caution = alternatives.some((a) => a.loss.gt(0));
  const rates =
    plan.rate !== undefined
      ? "Illustrative rate " + plan.rate + "%."
      : "Short-term rate " +
        (prefs.shortTermRate === null ? "unset" : prefs.shortTermRate + "%") +
        " · long-term rate " +
        (prefs.longTermRate === null ? "unset" : prefs.longTermRate + "%") +
        ".";
  const evidence = alternatives.flatMap((a) => [
    {
      title: a.method + " gain/loss",
      label:
        "Short " +
        cash(a.short) +
        " · long " +
        cash(a.long) +
        (a.unknown.isZero() ? "" : " · unknown " + cash(a.unknown)),
      value: cash(a.total),
      href: tax,
    },
    {
      title: a.method + " tax illustration",
      label: "Positive amounts by term · no loss credit",
      value: a.charge === null ? "Check rates / dates" : cash(a.charge),
      href: tax,
    },
    ...a.parts
      .slice(0, 4)
      .map((l) => ({
        title: a.method + " · " + l.qty + " " + symbol,
        label: "Acquired " + l.acquired + " · " + l.held,
        value: cash(l.gain),
        href: tax,
      })),
  ]);
  if (caution)
    evidence.push({
      title: "Potential wash-sale window",
      label: review.windowStart + " to " + review.windowEnd,
      value: risk.length ? "Check purchases" : "Verify activity",
      href: tax,
    });
  return {
    metric: {
      name: "FIFO gain/loss",
      value: first.total.toFixed(2),
      unit: "USD",
      label: requested + " " + symbol,
    },
    answer:
      "A hypothetical sale of " +
      requested +
      " " +
      symbol +
      " would produce " +
      cash(price.mul(requested)) +
      " before fees. Estimated FIFO gain/loss " +
      cash(first.total) +
      "." +
      (alternatives.length > 1
        ? " Selecting the highest-basis shares instead gives " + cash(specific.total) + "."
        : "") +
      (first.charge !== null && first.total.gt(0)
        ? " FIFO tax illustration " + cash(first.charge) + "."
        : ""),
    detail:
      (plan.amount || plan.salePercent ? "Fractional shares rounded down to six decimal places. " : "") +
      "Recorded price " +
      cash(price) +
      " as of " +
      (h.institutionPriceAsOf?.toISOString().slice(0, 10) ?? "an unknown date") +
      ". " +
      rates +
      " Gross illustration before other gains, state tax or wash-sale adjustments. No tax savings assumed for losses. Specific identification requires confirmation with your broker." +
      (caution
        ? " Review substantially identical purchases across accounts, including IRAs. " +
          (risk.length
            ? "Nearby same-symbol purchase found" +
              (risk.some((r) => r.retirement) ? " in a retirement account" : "") +
              "."
            : "Future repurchases are unknown.")
        : ""),
    evidence,
    followUps: prompt,
  };
}
