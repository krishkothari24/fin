import type { ChatStep, FinanceTool } from "@fin/shared";
import { cash, D } from "./calculations";

const methods: Record<FinanceTool, string> = {
  transactions:
    "I matched visible bank and card records by the filters shown below. Amount filters use the full charge. Category totals use matching split lines. Pending entries are shown separately and excluded from posted totals.",
  overview:
    "I add posted income, subtract expenses after refunds and exclude marked transfers and card payments. Savings rate is net cash flow divided by positive income.",
  spending:
    "I group posted expenses by category, using any saved corrections and splits, then subtract refunds. Marked transfers and card payments are excluded.",
  income:
    "I add posted income across visible USD accounts for this period. Transfers and investment activity are excluded.",
  overall:
    "I calculate net worth from available assets minus liabilities, then compare this month’s posted cash flow with the months that have recorded activity.",
  alerts:
    "I check your saved alert rules against budgets, available balances, due dates and investment price dates.",
  worth:
    "I add visible USD assets including recorded manual assets, then subtract debts. Missing balances are excluded.",
  balances: "I use the latest recorded balance for each matching visible USD account.",
  budgets:
    "I subtract each category’s net posted spending from its saved monthly limit. A negative remainder is an overrun.",
  bills:
    "I use active recurring streams and reported debt minimums. When a date range is set, I include the next reported or predicted date within that range.",
  goals:
    "I compare saved or linked balances with targets. A monthly pace spreads the remaining gap over the available months, without interest.",
  holdings: "I add recorded market values for matching USD positions. Gain is value minus known cost basis.",
  performance:
    "I subtract net external funding from the balance change. For the percentage I divide that result by the opening value plus time-weighted funding, using the recorded dates.",
  allocation:
    "I divide each holding’s value by the priced total in scope. A deposit changes the dollar target for every ticker. The proportional case splits the deposit across positive shortfalls.",
  activity:
    "I filter investment records by date and security. Realized gain estimates use matched purchase lots and recorded sales, before tax adjustments.",
  losses:
    "I compare taxable stock and fund values with cost basis and check same-symbol purchases around a hypothetical sale today. The results cannot establish deductibility.",
  recentSales:
    "I review recent taxable sales against available purchase history using FIFO and flag potential replacement purchases across accounts.",
  payoff:
    "I apply a month of interest, then cover the recorded minimums and apply remaining cash to either the highest rate or the smallest balance. I keep the payment budget fixed, rolling freed amounts to the next balance.",
  capacity:
    "I take the smaller of two amounts, with a floor of zero. Cash headroom is bank cash minus card balances, dated commitments, protected cash and the savings pace. Recurring surplus is average monthly net cash flow minus that pace.",
  forecast:
    "Each month I add the modeled net savings to the previous cash balance. The baseline repeats average monthly net cash flow from up to three prior active months.",
  growth:
    "Each month I multiply the previous value by one plus the annual rate divided by twelve, then add the monthly deposit. The baseline includes deposits with zero growth.",
  stress:
    "I multiply the selected non-cash market value by the decline percentage and subtract that loss from the selected portfolio value.",
  optimize:
    "For each ticker I calculate its target percentage of the post-deposit portfolio. I compare proportional funding with the allocation that minimizes squared dollar gaps, subject to exclusions, stock ceilings and spendable cents.",
  taxScenario:
    "I use recorded market value divided by shares for price. I subtract the basis of the shares selected in each case, separating gains by holding period. The tax illustration applies available rates to positive totals by period.",
  outlook:
    "I compare the most recent completed month with earlier active months, then check for unusual purchases, recurring price changes, alerts, allocation gaps and taxable losses.",
  monthlyClose:
    "I check reconciled statement coverage, compare posted transfers across visible accounts, and look for identical merchant, date and signed amount on the same account. Possible matches require your approval.",
  help: "",
};
export function method(s: ChatStep) {
  if (s.plan.oneOff)
    return "I subtract the larger of the reserve and linked savings, all card balances, dated payments and the monthly savings pace from bank cash. I compare a one-time purchase with that remaining cash, separately from recurring surplus.";
  return methods[s.plan.tool];
}

type Stats = Record<string, string>;
export type Finding = { step: number; topic: FinanceTool; reason: string; stats: Stats; text: string };
const numeric = (v: string | undefined) => {
  if (!v || !/^[-−+]?\$?[0-9,]+(?:\.\d+)?%?$/.test(v)) return;
  const n = v.replace(/[$,%+]/g, "").replace("−", "-");
  if (/^-?\d+(?:\.\d+)?$/.test(n) && n.length <= 40) return new D(n);
};

// Only the reason codes and explicitly selected aggregate signals go to the
// local ranker. Rendering, source attribution and all arithmetic stay in code.
export function findings(steps: ChatStep[]) {
  const out: Finding[] = [];
  for (const [index, s] of steps.entries()) {
    const topic = s.plan.tool;
    if (topic === "help" || !s.evidence.length) continue;
    const push = (reason: string, text: string, stats: Stats = {}) =>
      out.push({ step: index + 1, topic, reason, stats, text });
    const value = (title: string) => numeric(s.evidence.find((e) => e.title === title)?.value);
    const metric = numeric(s.metric?.value);
    if (topic === "capacity") {
      const a = value("Cash headroom"),
        b = value("Recurring surplus"),
        c = value("Card balances"),
        bills = value("Dated commitments");
      if (a && b && s.metric) {
        const limit = a.lte(b) ? "Cash after commitments" : "Recurring surplus after savings";
        const smaller = D.min(a, b);
        push(
          smaller.lt(0) ? "negative headroom" : a.lte(b) ? "cash is limiting" : "monthly net is limiting",
          smaller.lt(0)
            ? limit + " falls short by " + cash(smaller.abs()) + "."
            : limit +
                " sets the ceiling. The other constraint leaves " +
                cash(a.minus(b).abs()) +
                " more room.",
          { cashHeadroom: a.toFixed(2), monthlySurplus: b.toFixed(2) },
        );
      }
      if (c && bills && c.plus(bills).gt(0))
        push(
          "card and bill commitments",
          "Cards and upcoming payments account for " +
            cash(c.plus(bills)) +
            " of the cash set aside. Check for overlap before using this estimate.",
          { cards: c.toString(), datedPayments: bills.toString() },
        );
    } else if ((topic === "forecast" || topic === "growth") && s.projection) {
      const end = s.projection.series.at(-1)!;
      const total = new D(end.value),
        base = new D(end.baseline),
        gap = total.minus(base);
      if (topic === "forecast") {
        const negative = s.projection.series.find((v) => new D(v.value).lt(0));
        if (negative)
          push(
            "cash shortfall",
            "The projected cash balance is negative at the " +
              negative.period +
              " checkpoint. The baseline and scenario are shown separately.",
            { balance: negative.value },
          );
        push(
          "cash vs baseline",
          gap.isZero()
            ? "The scenario follows the current savings pace. Changing monthly spending will move it away from that baseline."
            : "By " +
                end.period +
                ", the scenario leaves " +
                cash(gap.abs()) +
                (gap.gt(0) ? " more" : " less") +
                " cash than the current pace.",
          { difference: gap.toFixed(2) },
        );
      } else {
        const pct = total.gt(0) && gap.gt(0) ? gap.div(total).times(100).toFixed(1) : null;
        push(
          "growth vs principal",
          "With deposits alone, the ending balance would be " +
            cash(base) +
            ". " +
            (gap.isZero()
              ? "No investment return is assumed."
              : gap.lt(0)
                ? "The modeled decline reduces it by " + cash(gap.abs()) + "."
                : "Growth contributes " + cash(gap) + (pct ? " (" + pct + "% of the ending value)." : ".")),
          { principal: base.toFixed(2), growth: gap.toFixed(2) },
        );
      }
    } else if (topic === "payoff" && metric) {
      const other = value("Smallest balance first");
      if (other)
        push(
          "payoff interest comparison",
          "The estimated interest is " +
            cash(metric) +
            " with the highest APR first and " +
            cash(other) +
            " with the smallest balance first, at the same monthly budget.",
          { highestRateFirst: metric.toFixed(2), smallestBalanceFirst: other.toFixed(2) },
        );
    } else if (topic === "stress" && metric) {
      push(
        "static downside",
        "The " +
          (s.plan.rate ?? 20) +
          "% shock applies to " +
          (s.plan.rate === 0
            ? "non-cash holdings"
            : cash(value("Exposed value") ?? metric.mul(100).div(s.plan.rate ?? 20)) +
              " of non-cash exposure") +
          ". Cash stays unchanged.",
        { decline: metric.toFixed(2) },
      );
    } else if (topic === "optimize") {
      const overlap = value("Overlap with loss tickers"),
        stock = value("Direct stocks after deposit"),
        left = value("Unassigned");
      if (overlap?.gt(0))
        push(
          "potential replacement purchases",
          cash(overlap) +
            " of the constrained deposit overlaps with loss tickers. Check dates and reinvestments before relying on any tax estimate.",
          { overlap: overlap.toFixed(2) },
        );
      if (left?.gt(0))
        push(
          "deposit partly unassigned",
          "The available targets and limits leave " + cash(left) + " of the deposit in cash.",
          { unassigned: left.toFixed(2) },
        );
      if (stock)
        push(
          "direct stock exposure",
          "Direct stocks account for " +
            stock.toFixed(2) +
            "% after the constrained deposit. Funds may add exposure to the same companies.",
          { directStockPercent: stock.toFixed(2) },
        );
    } else if (topic === "taxScenario") {
      const fifo = value("FIFO gain/loss"),
        high = value("High basis gain/loss");
      if (fifo && high)
        push(
          "lot choice changes gain",
          "The lot choices differ by " +
            cash(fifo.minus(high).abs()) +
            " in realized gain or loss before adjustments. Check which lots your broker would actually use.",
          { fifo: fifo.toFixed(2), highBasis: high.toFixed(2) },
        );
      if (s.evidence.some((e) => e.title === "Potential wash-sale window"))
        push(
          "loss in a modeled lot",
          "At least one modeled lot has a loss. Check for replacement purchases, including automatic reinvestment in retirement accounts.",
        );
    } else if (topic === "overall") {
      const net = value("Monthly report"),
        rolling = value("Net cash flow"),
        liab = value("Liabilities"),
        assets = value("Assets");
      if (net && rolling)
        push(
          "current vs longer cash flow",
          "Net cash flow is " +
            cash(net) +
            " this month and " +
            cash(rolling) +
            " over the recorded review period, including this month.",
          { netMonth: net.toString(), netPeriod: rolling.toString() },
        );
      if (assets?.gt(0) && liab?.gte(0))
        push(
          "liabilities as share of assets",
          "Reported liabilities equal " +
            liab.div(assets).mul(100).toFixed(1) +
            "% of recorded assets. Missing balances can change this ratio.",
          { assets: assets.toString(), liabilities: liab.toString() },
        );
    } else if (topic === "outlook") {
      const spikes = s.evidence.filter((e) => e.href.startsWith("/transactions?id=")).length;
      const changes = s.evidence.filter((e) => e.label.startsWith("Latest recurring charge")).length;
      if (spikes || changes)
        push(
          "unusual charges",
          "The review found " +
            spikes +
            " unusual purchases and " +
            changes +
            " recurring increases in the results shown. Check the receipts before treating these changes as a new trend.",
          { spikes: String(spikes), increases: String(changes) },
        );
    } else if (topic === "losses" && metric) {
      push(
        "unrealized taxable losses",
        "The " +
          cash(metric) +
          " loss is unrealized. Any tax impact depends on the lots sold, replacement purchases and other gains.",
        { unrealizedLoss: metric.toFixed(2) },
      );
    } else if (topic === "recentSales" && s.evidence.some((e) => e.value !== "Open")) {
      push(
        "possible replacement activity",
        "A recent sale needs a separate check for replacement shares and missing basis. FIFO estimates can differ from broker records.",
      );
    }
    if (steps.length > 1 && !out.some((f) => f.step === index + 1)) {
      if (
        [
          "transactions",
          "spending",
          "income",
          "overview",
          "holdings",
          "allocation",
          "performance",
          "budgets",
          "worth",
          "bills",
          "goals",
          "balances",
          "activity",
          "alerts",
        ].includes(topic)
      )
        push(
          "verify calculation",
          method(s),
          metric && topic !== "transactions" ? { [s.metric!.unit]: metric.toString() } : {},
        );
    }
  }
  return out;
}
