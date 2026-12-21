import { Injectable } from "@nestjs/common";
import type { AdvisorFinding, AdvisorReview } from "@fin/shared";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { monthOf, plusDays, today } from "../calendar";
import { ledger } from "../aggregations/ledger";
import { AggregationsService } from "../aggregations/aggregations.service";
import { AlertsService } from "../alerts/alerts.service";
import { InvestmentsService } from "../investments/investments.service";
import { RecurringService } from "../recurring/recurring.service";
import { D, cash, sum } from "./calculations";

type Spike = {
  id: string;
  merchant: string;
  date: Date;
  amount: Prisma.Decimal;
  typical: Prisma.Decimal;
  count: number;
};

@Injectable()
export class ReviewService {
  constructor(
    private readonly db: PrismaService,
    private readonly totals: AggregationsService,
    private readonly alerts: AlertsService,
    private readonly investments: InvestmentsService,
    private readonly recurring: RecurringService,
  ) {}
  // Computed when the dashboard or chat requests it. No scheduled task or AI
  // call, and no profile data stored across users or left in a shared cache.
  async get(userId: string): Promise<AdvisorReview> {
    const date = today(),
      first = monthOf(date) + "-01",
      historyStart = monthOf(date, -6) + "-01",
      recent = plusDays(date, -29);
    const [history, portfolio, alerts, recurring, spikes] = await Promise.all([
      this.totals.cashFlow(userId, historyStart, plusDays(first, -1)),
      this.investments.review(userId),
      this.alerts.list(userId),
      this.recurring.listRecurring(userId, { activeOnly: true }),
      this.db.$queryRaw<Spike[]>`${ledger(userId, historyStart, date)}, payments AS (
        SELECT id,date,merchant,sum(amount) AS amount FROM ledger WHERE kind='expense'
        GROUP BY id,date,merchant HAVING sum(amount)>0
      ), baseline AS (
        SELECT lower(merchant) AS merchant, count(*)::int count,
          (percentile_cont(.5) WITHIN GROUP (ORDER BY amount::float8))::numeric typical
        FROM payments WHERE date<${recent}::date GROUP BY lower(merchant) HAVING count(*)>=3
      )
      SELECT p.*,b.typical,b.count FROM payments p JOIN baseline b ON lower(p.merchant)=b.merchant
      WHERE p.date>=${recent}::date AND p.amount>=b.typical*1.5 AND p.amount-b.typical>=25
      ORDER BY p.amount-b.typical DESC LIMIT 5`,
    ]);
    const findings: AdvisorFinding[] = [];
    if (history.length >= 2) {
      const current = history.at(-1)!,
        others = history.slice(0, -1);
      const avg = sum(others.map((h) => h.net)).div(others.length),
        diff = new D(current.net).minus(avg);
      findings.push({
        kind: "cash",
        title: current.month + " net cash flow",
        value: cash(current.net),
        label:
          cash(diff.abs()) +
          (diff.lt(0) ? " below" : " above") +
          " the prior " +
          others.length +
          " active-month average",
        href: "/report?month=" + current.month,
        question: "How much was left over in " + current.month + "?",
      });
    } else
      findings.push({
        kind: "history",
        title: "More history needed",
        value: "Import",
        label: "Add two prior months to compare cash flow",
        href: "/import",
        question: "What is my net worth?",
      });
    for (const s of spikes)
      findings.push({
        kind: "spike",
        title: s.merchant,
        value: cash(s.amount),
        label:
          s.date.toISOString().slice(0, 10) +
          " · median " +
          cash(s.typical) +
          " across " +
          s.count +
          " earlier charges",
        href: "/transactions?id=" + s.id,
        question: "Show my largest purchases in the last 30 days",
      });
    for (const b of recurring.outflows) {
      if (!b.lastAmount || b.currency !== "USD" || !b.averageAmount || b.firstDate === b.lastDate) continue;
      const delta = new D(b.lastAmount).minus(b.averageAmount);
      if (delta.lt(1) || delta.lt(new D(b.averageAmount).mul(".10"))) continue;
      findings.push({
        kind: "recurring",
        title: b.merchantName ?? b.description,
        value: cash(b.lastAmount),
        label: "Latest recurring charge · " + cash(delta) + " above average",
        href: "/recurring",
        question: "Which subscriptions are getting more expensive?",
      });
    }
    for (const a of alerts.alerts.slice(0, 6)) {
      findings.push({
        kind: a.kind === "budget" ? "budget" : a.kind === "price" ? "price" : "bill",
        title: a.title,
        value: a.value === null ? "Review" : cash(a.value),
        label: a.note + (a.date ? " · " + a.date : ""),
        href: a.href,
        question:
          a.kind === "budget"
            ? "Am I over budget?"
            : a.kind === "price"
              ? "Show my holdings"
              : "What needs my attention?",
      });
    }
    if (new D(portfolio.total).gt(0)) {
      const rows = portfolio.allocation
        .filter((r) => r.target !== null)
        .map((r) => ({ ...r, delta: new D(r.percent).minus(r.target!) }))
        .sort((a, b) => b.delta.abs().cmp(a.delta.abs()));
      for (const r of rows.filter((row) => row.delta.abs().gte(2)).slice(0, 2)) {
        findings.push({
          kind: "drift",
          title: r.symbol + " target drift",
          label: r.percent + "% now · target " + r.target + "%",
          value: (r.delta.gt(0) ? "+" : "") + r.delta.toFixed(2) + " pp",
          href: "/investments?tab=allocation",
          question: "Which positions are above their targets?",
        });
      }
    }
    if (portfolio.losses.length)
      findings.push({
        kind: "loss",
        title: "Taxable losses to review",
        label: portfolio.losses.length + " lots or positions · verify nearby purchases",
        value: cash(sum(portfolio.losses.map((l) => l.loss))),
        href: "/investments?tab=tax",
        question: "Which tax losses could I harvest?",
      });
    return { date, months: history.length, findings };
  }
}
