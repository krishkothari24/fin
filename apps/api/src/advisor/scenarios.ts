import { Injectable } from "@nestjs/common";
import type {
  AdvisorPreferences,
  AnswerBody,
  ChatPlan,
  PortfolioReview,
  HoldingDto,
  AdviceLink,
} from "@fin/shared";
import { PrismaService } from "../prisma/prisma.service";
import { monthOf, plusDays, today } from "../calendar";
import { AggregationsService } from "../aggregations/aggregations.service";
import { InvestmentsService } from "../investments/investments.service";
import { RecurringService } from "../recurring/recurring.service";
import { LiabilitiesService } from "../liabilities/liabilities.service";
import { GoalsService } from "../goals/goals.service";
import { D, cash, sum, liquidity, simulate, optimize } from "./calculations";
import { allocationImpact } from "./allocation-impact";
import { sale } from "./sale";
import { ReviewService } from "./review";
import { securityReference } from "./references";

const planningPrompts = [
  "How much can I invest this month?",
  "Project my savings for 12 months",
  "What needs my attention?",
];
const investmentPrompts = ["Compare allocations for $500", "Stress test a 20% decline", "Review tax losses"];
const alloc = "/investments?tab=allocation";
const row = (title: string, label: string, value: string, href: string): AdviceLink => ({
  title,
  label,
  value,
  href,
});
const rateNote =
  "Illustration only. Assumes constant nominal returns, monthly compounding and month-end deposits. Fees, inflation and taxes are excluded.";
const stop = (answer: string): AnswerBody => ({ answer, evidence: [], followUps: investmentPrompts });
export function matchingAccount(a: PortfolioReview["accounts"][number], hint?: string) {
  if (!hint) return true;
  if (hint === "retirement") return a.status === "retirement";
  if (hint === "brokerage") return a.status === "taxable";
  return [a.name, a.institution, a.subtype].join(" ").toLowerCase().includes(hint.toLowerCase());
}
export function scopedHoldings(review: PortfolioReview, holdings: HoldingDto[], p: ChatPlan) {
  const ids = new Set(review.accounts.filter((a) => matchingAccount(a, p.account)).map((a) => a.id));
  return holdings.filter(
    (h) =>
      ids.has(h.accountId) &&
      h.currency === "USD" &&
      h.value !== null &&
      Number(h.value) >= 0 &&
      h.quantity !== null &&
      Number(h.quantity) >= 0,
  );
}

@Injectable()
export class Scenarios {
  constructor(
    private readonly db: PrismaService,
    private readonly totals: AggregationsService,
    private readonly investments: InvestmentsService,
    private readonly goals: GoalsService,
    private readonly recurring: RecurringService,
    private readonly liabilities: LiabilitiesService,
    private readonly reviews: ReviewService,
  ) {}
  async outlook(userId: string, q: string): Promise<AnswerBody> {
    const report = await this.reviews.get(userId);
    const subset = /subscription|recurring|price (?:change|hike|increase)/i.test(q)
      ? "recurring"
      : /spikes?|outliers?|anomal|unusual/i.test(q)
        ? "spike"
        : undefined;
    const rows = report.findings.filter((r) => !subset || r.kind === subset);
    const empty =
      subset === "recurring"
        ? "No active recurring charge is both $1 and 10% above its recorded average."
        : "No qualifying unusual purchases found in the last 30 days.";
    return {
      answer: !rows.length
        ? empty
        : subset === "recurring"
          ? rows.length + " recurring payments above their recent averages."
          : subset === "spike"
            ? rows.length + " unusually large purchases to review."
            : "Here are the latest checks across cash flow, bills and investments.",
      detail:
        "Through " +
        report.date +
        ". Spikes require a charge at least $25 and 50% above the median of three or more prior purchases from that merchant in the lookback. A change can be legitimate.",
      evidence: rows.slice(0, 14).map(({ kind, question, ...r }) => r),
      followUps: [...new Set(rows.map((r) => r.question).concat(planningPrompts))].slice(0, 3),
    };
  }
  async money(
    userId: string,
    p: ChatPlan,
    prefs: AdvisorPreferences,
  ): Promise<{ body: AnswerBody; capacity?: string }> {
    if (p.clarify)
      return {
        body: {
          answer:
            p.tool === "forecast"
              ? "For a bank cash forecast, specify a monthly dollar change and a horizon of 1 to 600 months. For compound returns, ask for an investment projection."
              : "Use a cash reserve between 0 and 36 months.",
          evidence: [],
          followUps: planningPrompts,
        },
      };
    const day = today();
    const [history, accounts, streams, liabs, goals] = await Promise.all([
      this.totals.cashFlow(userId, monthOf(day, -3) + "-01", plusDays(monthOf(day) + "-01", -1)),
      this.db.account.findMany({
        where: { item: { userId }, isHidden: false, currency: "USD", type: { in: ["depository", "credit"] } },
        select: { type: true, currentBalance: true },
      }),
      this.recurring.listRecurring(userId, { activeOnly: true }),
      this.liabilities.listLiabilities(userId),
      this.goals.list(userId),
    ]);
    const r = liquidity(day, history, accounts, streams.outflows, liabs.liabilities, goals, prefs, p);
    const lastMonth = "/report?month=" + monthOf(day, -1);
    const base = [
      row("Cash in bank", "Visible USD bank balances", cash(r.cashBalance), "/accounts"),
      row("Average monthly net", r.months + " prior active months", cash(r.averageNet), lastMonth),
      row("Average expenses", "Excludes marked transfers", cash(r.averageSpending), lastMonth),
    ];
    if (p.tool === "forecast") {
      if (
        !r.months ||
        !accounts.some((a) => a.type === "depository") ||
        accounts.some((a) => a.type === "depository" && a.currentBalance === null)
      ) {
        return {
          body: {
            answer: "I need recorded bank balances and at least one prior month of income or expenses.",
            evidence: [row("Add history", "Accounts and transactions", "Open", "/import")],
            followUps: planningPrompts,
          },
        };
      }
      const months = p.months ?? 12,
        initial = new D(p.initial ?? r.cashBalance),
        extra = new D(p.reduction ?? 0).minus(p.extraSpending ?? 0);
      if (extra.gt(r.averageSpending))
        return {
          body: {
            answer:
              "The proposed cut exceeds average monthly expenses of " +
              cash(r.averageSpending) +
              ". Enter a smaller monthly cut.",
            evidence: base,
            followUps: planningPrompts,
          },
        };
      const monthly = new D(p.payment ?? r.averageNet).plus(extra);
      const projection = simulate(initial, monthly, 0, months, day, r.averageNet);
      const answer =
        "At " +
        cash(monthly) +
        " net per month, projected bank cash in " +
        months +
        " months is " +
        cash(projection.total) +
        ". That’s " +
        cash(projection.total.minus(initial)) +
        " from the starting balance.";
      return {
        body: {
          metric: {
            name: "Projected cash",
            label: months + " months at " + cash(monthly) + "/mo",
            value: projection.total.toFixed(2),
            unit: "USD",
          },
          answer,
          detail:
            "Starting at " +
            cash(initial) +
            ". " +
            (p.reduction
              ? "Spending falls by " + cash(p.reduction) + " per month. "
              : p.extraSpending
                ? "Spending rises by " + cash(p.extraSpending) + " per month. "
                : "") +
            "Baseline uses the last " +
            r.months +
            " active months within the prior quarter. Excludes interest, changes in transfers, new debt and one-time shocks." +
            (r.months < 3 ? " Limited history." : "") +
            (projection.total.lt(0) ? " The scenario has a funding shortfall." : ""),
          evidence: [
            ...base,
            row(
              "At current pace",
              "End of " + projection.series.at(-1)!.period,
              cash(projection.baseline),
              lastMonth,
            ),
            row(
              "Difference",
              "Modeled minus current pace",
              cash(projection.total.minus(projection.baseline)),
              lastMonth,
            ),
          ],
          projection: {
            title: "Bank cash projection",
            baseline: "Current pace",
            scenario: "Scenario",
            series: projection.series,
          },
          followUps: [
            "What if I cut spending by $200 a month?",
            "What about 24 months?",
            "How much can I invest this month?",
          ],
        },
      };
    }
    const positive = r.capacity?.gt(0);
    const headroom = D.max(0, r.cashRoom).toDecimalPlaces(2, D.ROUND_DOWN);
    const amount = p.amount ? new D(p.amount) : undefined;
    const chosen = r.capacity !== null && amount ? D.min(r.capacity, amount) : r.capacity;
    const answer =
      p.oneOff && r.capacity !== null
        ? "After the reserve, card balances, dated bills and savings pace, the one-time cash headroom is " +
          cash(headroom) +
          "." +
          (amount
            ? " A " +
              cash(amount) +
              " purchase would " +
              (amount.lte(headroom)
                ? "leave " + cash(headroom.minus(amount)) + " of that headroom."
                : "exceed it by " + cash(amount.minus(headroom)) + ".")
            : "") +
          " The separate monthly surplus after savings is " +
          cash(r.recurringRoom) +
          "."
        : r.capacity === null
          ? "I can’t estimate available cash yet. I found " + r.incomplete.join(", ") + "."
          : positive
            ? "The lower of cash headroom and recurring surplus is " +
              cash(r.capacity) +
              " for this month." +
              (amount
                ? " A " +
                  cash(amount) +
                  " contribution is " +
                  (r.capacity.gte(amount)
                    ? "within that estimate."
                    : cash(amount.minus(r.capacity)) + " above that estimate.")
                : "")
            : "The modeled contribution is $0.00. " +
              (r.cashRoom.lte(0)
                ? "Cash is below the modeled commitments."
                : "The trailing surplus does not cover the savings pace.");
    const detail =
      "Keeps the larger of linked savings and " +
      r.reserveMonths +
      " months of spending. Sets aside reported cards, the next dated recurring payments and loan minimums within 30 days, plus the larger of the goal pace and your savings floor. Payments may overlap. Check missing bills, transfers and account limits." +
      (prefs.priority === "debt"
        ? " Your debt priority makes the outstanding balances especially relevant."
        : "");
    return {
      capacity: p.oneOff ? undefined : chosen?.toFixed(2),
      body: {
        metric:
          p.oneOff || r.capacity === null
            ? undefined
            : {
                name: "Estimated capacity",
                value: r.capacity.toFixed(2),
                unit: "USD",
                label: r.reserveMonths + " months reserve",
              },
        answer,
        detail,
        evidence: [
          ...base,
          row("Cash reserve", r.reserveMonths + " months of spending", cash(r.reserve), "/cash-flow"),
          row("Protected goal savings", "Linked goal balances", cash(r.protectedGoals), "/goals"),
          row("Card balances", "Reported debt", cash(r.outstanding), "/liabilities"),
          row("Dated commitments", "Next dates in 30 days", cash(r.bills), "/recurring"),
          row("Savings and goal pace", "Monthly amount protected", cash(r.plannedSavings), "/goals"),
          row("Cash headroom", "After reserves and commitments", cash(r.cashRoom), "/accounts"),
          row("Recurring surplus", "After savings pace", cash(r.recurringRoom), lastMonth),
        ],
        followUps: positive
          ? [
              "How much can I invest and how would I allocate it?",
              "Project my savings for 12 months",
              "Which bills are due this month?",
            ]
          : planningPrompts,
      },
    };
  }

  async portfolio(userId: string, p: ChatPlan, prefs: AdvisorPreferences, q: string): Promise<AnswerBody> {
    const day = today();
    if (p.clarify && p.tool !== "taxScenario")
      return stop(
        p.clarify === "rates"
          ? "Use one percentage for each scenario. You can compare rates in separate questions."
          : "Choose a horizon of 1 to 600 months. Use a starting dollar amount and a monthly deposit, such as “Start with $5,000 and project $250 a month for 5 years at 4%.”",
      );
    const amount = p.tool === "optimize" ? (p.amount ?? prefs.contribution) : "0";
    const avoid = p.avoidLosses ?? (prefs.avoidLosses && !/include (?:all|every)/i.test(q));
    const [review, { holdings }] = await Promise.all([
      this.investments.review(userId, amount, avoid ? "losses" : (p.exclude ?? [])),
      this.investments.listHoldings(userId),
    ]);
    const code = securityReference(
      q,
      holdings.map((h) => h.security),
    );
    if (code) p.term = code;
    if (p.tool === "taxScenario") {
      const positions = await this.db.holding.findMany({
        where: { account: { item: { userId }, isHidden: false, type: "investment", currency: "USD" } },
        include: { security: true },
      });
      return sale(p, positions, review, prefs);
    }
    const visible = scopedHoldings(review, holdings, p);
    const matching = visible.filter((h) => !p.term || h.security.tickerSymbol?.toUpperCase() === p.term);
    const value = sum(matching.map((h) => h.value!));
    const basis = p.term ?? p.account ?? "Portfolio";
    if (p.tool === "growth") {
      const rate = p.rate ?? prefs.annualReturn,
        months = p.months ?? prefs.horizonYears * 12;
      const payment = p.payment ?? prefs.contribution;
      if (Math.abs(rate) > 50) return stop("Choose an annual scenario rate between −50% and 50%.");
      if (!matching.length && !p.initial && (p.term || p.account))
        return stop("No matching priced USD positions for this projection.");
      const initial = new D(p.initial ?? value);
      if (!initial.gt(0) && !Number(payment))
        return stop("Give me a starting amount or a monthly deposit to project.");
      const { total, baseline, series } = simulate(initial, payment, rate, months, day);
      const start = initial.toFixed(2);
      return {
        metric: {
          name: "Projected value",
          value: total.toFixed(2),
          label: basis + " · " + months + " months at " + rate + "%",
          unit: "USD",
        },
        answer:
          cash(total) +
          " after " +
          months +
          " months at " +
          rate +
          "% per year, starting with " +
          cash(start) +
          " and adding " +
          cash(payment) +
          " per month.",
        detail:
          rateNote + (rate === 0 ? " No returns are assumed. Supply a percentage to test another rate." : ""),
        projection: {
          title: basis + " projection",
          baseline: "Principal + deposits",
          scenario: "With growth",
          series,
        },
        evidence: [
          row("Starting value", p.initial ? "Custom starting amount" : basis, cash(start), "/investments"),
          row("Future deposits", months + " payments", cash(new D(payment).times(months)), alloc),
          row(
            "Estimated growth",
            "At " + rate + "% nominal",
            cash(total.minus(baseline)),
            "/investments?tab=returns",
          ),
        ],
        followUps: [
          "What if I contributed $500 each month?",
          "What about 5% per year?",
          "Stress test a 20% decline",
        ],
      };
    }
    if (p.tool === "stress") {
      if (!matching.length) return stop("No matching priced positions for this stress test.");
      const rate = p.rate ?? 20;
      if (rate > 100 || rate < 0) return stop("Choose a decline from 0% to 100%.");
      const riskRows = matching.filter(
        (h) =>
          !h.security.isCashEquivalent &&
          h.security.type?.toLowerCase() !== "cash" &&
          h.security.tickerSymbol !== "CASH",
      );
      const exposed = sum(riskRows.map((h) => h.value!));
      const loss = exposed.mul(rate).div(100);
      return {
        metric: {
          name: "Modeled decline",
          label: basis + " at " + rate + "%",
          unit: "USD",
          value: loss.toFixed(2),
        },
        answer:
          "A simultaneous " +
          rate +
          "% decline in the selected non-cash positions would lower their combined account value by " +
          cash(loss) +
          ", leaving " +
          cash(value.minus(loss)) +
          " in the selection.",
        detail:
          basis +
          " · static USD holdings, cash unchanged. Funds can overlap. This scenario does not predict a market outcome.",
        evidence: [
          row("Exposed value", "Selected non-cash positions", cash(exposed), "/investments"),
          row("Cash unchanged", "Cash equivalents", cash(value.minus(exposed)), "/investments"),
          ...riskRows
            .slice(0, 10)
            .map((h) =>
              row(
                h.security.tickerSymbol ?? "Security",
                review.accounts.find((a) => a.id === h.accountId)?.name ?? "Position",
                cash(new D(h.value!).mul(-rate).div(100)),
                "/investments",
              ),
            ),
        ],
        followUps: [
          "What about a 30% decline?",
          "How concentrated is my portfolio?",
          "Compare allocations for $500",
        ],
      };
    }
    if (!review.allocation.length || review.allocation[0].target === null)
      return {
        answer: "Set target percentages to compare deposit strategies.",
        evidence: [row("Portfolio targets", "Save a mix totaling 100%", "Set targets", alloc)],
        followUps: investmentPrompts,
      };
    const funds = new D(amount);
    if (!funds.gt(0))
      return {
        answer:
          "Specify a positive deposit to compare two no-sale allocations. You can also save a monthly contribution in Memory.",
        evidence: [row("Targets", "Saved allocation", "Open", alloc)],
        followUps: ["Compare allocations for $500", "Review tax losses"],
      };
    const stocks = new Set(
      holdings
        .filter((h) => ["stock", "equity"].includes(h.security.type?.toLowerCase() ?? ""))
        .map((h) => h.security.tickerSymbol?.toUpperCase() ?? ""),
    );
    const opt = optimize(review.allocation, funds, review.skipSymbols, stocks, prefs.singleStockLimit);
    const impact = allocationImpact(opt, review, holdings);
    const { standard, optimized } = impact;
    const unclassified = [...new Set([...standard.unclassified, ...optimized.unclassified])];
    const overlap = [...new Set([...standard.symbols, ...optimized.symbols])];
    const exposure = (m: typeof standard) =>
      m.largest ? m.largest.symbol + " · " + m.largest.percentage + "%" : "None classified";
    const picked = opt.items
      .filter((i) => i.assigned.gt(0) || i.standard.gt(0))
      .sort((a, b) => b.assigned.cmp(a.assigned));
    const top = picked.find((i) => i.assigned.gt(0));
    const delta = opt.standardError.minus(opt.optimizedError);
    const shock = p.rate !== undefined && p.rate >= 0 ? p.rate : 20;
    const riskFactor = new D(shock).div(100);
    const gap = delta.toDecimalPlaces(2).isZero()
      ? "Both leave the same rounded target error."
      : "The constrained split leaves " +
        cash(delta.abs()) +
        (delta.gt(0) ? " less" : " more") +
        " target error.";
    return {
      metric: {
        name: "Target error",
        value: opt.optimizedError.toFixed(2),
        unit: "USD",
        label: cash(funds) + " deposit",
      },
      answer:
        "For " +
        cash(funds) +
        ", spreading money proportionally across shortfalls leaves a combined target error of " +
        cash(opt.standardError) +
        ". Minimizing squared gaps with your stock limit leaves " +
        cash(opt.optimizedError) +
        ". " +
        gap +
        (top ? " The largest modeled addition is " + cash(top.assigned) + " to " + top.symbol + "." : ""),
      detail:
        "Whole portfolio · no sales. Error is the square root of summed squared dollar gaps. The second strategy caps new single-stock purchases at " +
        prefs.singleStockLimit +
        "% of post-deposit value. Includes no fund look-through, taxes or fees. " +
        (review.skipSymbols.length ? "Skipped " + review.skipSymbols.join(", ") + ". " : "") +
        (opt.unassigned.gt(0) ? cash(opt.unassigned) + " stays unassigned. " : "") +
        (unclassified.length
          ? "Unclassified targets have no stock cap and are treated as non-cash in the drop scenario (" +
            unclassified.join(", ") +
            "). "
          : "") +
        (overlap.length
          ? "Review contributions to " +
            overlap.join(", ") +
            " alongside current taxable losses and recent loss sales. "
          : "") +
        "The allocation link opens the proportional case.",
      scenario: { contribution: review.contribution, skipSymbols: review.skipSymbols },
      evidence: [
        row(
          "Largest direct stock",
          "Proportional " + exposure(standard) + " · constrained",
          exposure(optimized),
          alloc,
        ),
        row(
          "Direct stocks after deposit",
          "Proportional " + standard.equity + "% · constrained",
          optimized.equity + "%",
          alloc,
        ),
        row(
          "Added loss in a " + shock + "% drop",
          "New non-cash deposits only · proportional " +
            cash(standard.addedRisk.mul(riskFactor)) +
            " · constrained",
          cash(optimized.addedRisk.mul(riskFactor)),
          alloc,
        ),
        row(
          "Overlap with loss tickers",
          "Proportional " + cash(standard.overlap) + " · constrained",
          cash(optimized.overlap),
          "/investments?tab=tax",
        ),
        ...picked
          .slice(0, 14)
          .map((i) =>
            row(i.symbol, "Proportional " + cash(i.standard) + " · minimum gap", cash(i.assigned), alloc),
          ),
        row(
          "Unassigned",
          "Proportional " + cash(review.unassigned) + " · minimum gap",
          cash(opt.unassigned),
          alloc,
        ),
      ],
      followUps: ["Check recent wash-sale windows", "Stress test a 20% decline", "Review tax losses"],
    };
  }
}
