import { Frontier } from "./frontier";
import type { AuthUser } from "../auth/supabase-jwt.guard";
import type { AiRoute } from "@fin/shared";
import { debtAnswer } from "./payoff";
import { AdvisorMemory, proposedPreferences } from "./preferences";
import { Scenarios, matchingAccount, scopedHoldings } from "./scenarios";
import { workflows, needsMerchants, comparableMerchants, recentPlan } from "./workflows";
import { describe, synthesize } from "./synthesis";
import { sum } from "./calculations";
import { AlertsService } from "../alerts/alerts.service";
import { estimateSales } from "../investments/portfolio";
import { bankReference, securityReference } from "./references";
import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { ChatPlan, ChatAnswer, ChatScope, ChatStep, AnswerBody } from "@fin/shared";
import { ledger } from "../aggregations/ledger";
import { lastDay, monthOf, plusDays, today } from "../calendar";
import { PrismaService } from "../prisma/prisma.service";
import { AggregationsService } from "../aggregations/aggregations.service";
import { InvestmentsService } from "../investments/investments.service";
import { BudgetsService } from "../budgets/budgets.service";
import { GoalsService } from "../goals/goals.service";
import { RecurringService } from "../recurring/recurring.service";
import { LiabilitiesService } from "../liabilities/liabilities.service";
import { Planner } from "./planner";
import { MonthlyCloseService } from "../transactions/monthly-close";
import { localAnswer } from "./local-answer";
import { sensitive, blocked } from "./language";

const D = Prisma.Decimal;
type Response = AnswerBody;
const format = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
function usd(value: string | Prisma.Decimal | number) {
  return format.format(Number(value));
}
function label(category: string) {
  return category.toLowerCase().replaceAll("_", " ");
}
function escapeLike(term: string) {
  return term.replace(/[\\%_]/g, "\\$&");
}
function item(title: string, label: string, value: string, href: string) {
  return { title, label, value, href };
}
const financePrompts = [
  "How am I doing this month?",
  "Where did my money go last month?",
  "Show my recent purchases",
];
const portfolioPrompts = [
  "How concentrated is my portfolio?",
  "Review tax losses",
  "Show my Roth IRA holdings",
];

@Injectable()
export class Advisor {
  constructor(
    private readonly db: PrismaService,
    private readonly planner: Planner,
    private readonly totals: AggregationsService,
    private readonly investments: InvestmentsService,
    private readonly budgets: BudgetsService,
    private readonly goals: GoalsService,
    private readonly recurring: RecurringService,
    private readonly debt: LiabilitiesService,
    private readonly alerts: AlertsService,
    private readonly memory: AdvisorMemory,
    private readonly scenarios: Scenarios,
    private readonly frontier: Frontier,
    private readonly monthlyClose: MonthlyCloseService,
  ) {}

  async ask(
    user: AuthUser,
    question: string,
    scope: ChatScope,
    previous?: ChatPlan,
    history: ChatPlan[] = [],
    route?: AiRoute,
    recent: { question: string; reply: string }[] = [],
  ): Promise<ChatAnswer> {
    const userId = user.id;
    if (user.localTrial && sensitive(question))
      return {
        plan: { tool: "help" },
        engine: "Built-in",
        answer:
          "Please rephrase without passwords, codes, account numbers, links or contact details. Fin did not send this question to a model.",
        evidence: [],
        followUps: [],
      };
    // Financial records are read only between the two independent model calls.
    // Nothing in the model output can request a write, set identity or supply SQL.
    const pending = proposedPreferences(question);
    if (pending) {
      const ok = Object.keys(pending).length > 0;
      return {
        plan: { tool: "help" },
        engine: "Built-in",
        answer: ok
          ? "Review this change before saving it to Memory."
          : "Open Memory to choose a reserve, contribution, horizon or rate.",
        evidence: [],
        followUps: [],
        pendingPreference: ok ? pending : undefined,
      };
    }
    const last = recentPlan(question, scope, previous, history);
    const trialModel = user.localTrial ? this.planner.model : undefined;
    const cloud = user.localTrial ? undefined : await this.frontier.turn(user, route, question, scope, last);
    const { plan, engine, also, parts } = await this.planner.route(question, scope, last, cloud);
    const { steps, prefs } = await this.db.withUserContext(userId, async () => {
      const prefs = await this.memory.get(userId);
      const merchants = needsMerchants(question, scope, plan)
        ? comparableMerchants(
            question,
            (
              await this.db.$queryRaw<{ merchant: string }[]>`
        SELECT DISTINCT coalesce(t.merchant_name,t.name) merchant FROM transactions t
        JOIN accounts a ON a.id=t.account_id JOIN plaid_items i ON i.id=a.item_id
        WHERE i.user_id=${userId}::uuid AND NOT a.is_hidden AND a.type<>'investment'
          AND t.currency='USD' AND length(coalesce(t.merchant_name,t.name)) BETWEEN 3 AND 100
        ORDER BY 1 LIMIT 5000`
            ).map((m) => m.merchant),
          )
        : [];
      const requests = plan.tool === "monthlyClose" ? [{ plan, q: question }] : workflows(question, scope, plan, also, last, merchants, today(), parts);
      const steps: ChatStep[] = [];
      let capacity: string | undefined;
      for (const { plan: p, q } of requests) {
        let body: AnswerBody;
        if (p.tool === "capacity" || p.tool === "forecast") {
          const r = await this.scenarios.money(userId, p, prefs);
          if (p.tool === "capacity") capacity = r.capacity;
          body = r.body;
        } else if (p.tool === "outlook") body = await this.scenarios.outlook(userId, q);
        else if (["stress", "taxScenario", "growth", "optimize"].includes(p.tool)) {
          if (p.tool === "optimize" && steps[0]?.plan.tool === "capacity") {
            if (!capacity || Number(capacity) <= 0) continue;
            p.amount = capacity;
          }
          if (p.tool === "optimize" && prefs.avoidLosses && !/include (?:all|every)/i.test(q))
            p.avoidLosses = true;
          body = await this.scenarios.portfolio(userId, p, prefs, q);
        } else {
          if (p.tool === "allocation" && p.amount && prefs.avoidLosses && !/include (?:all|every)/i.test(q))
            p.avoidLosses = true;
          body = await this.answer(userId, p, scope, q);
        }
        steps.push({ ...body, plan: p });
      }
      return { steps, prefs };
    });
    const [first, ...others] = steps;
    const localModel = this.planner.model;
    const model = this.planner.managed && engine === localModel?.name ? localModel : undefined;
    const synthesis = await synthesize(steps, prefs, model, cloud);
    const response =
      trialModel?.request && !blocked(question, scope) && (engine === trialModel.name || plan.explain)
        ? await localAnswer(trialModel, scope, question, steps, recent, synthesis?.text)
        : undefined;
    return {
      ...first,
      engine: response
        ? "Qwen 3.5 9B"
        : trialModel && engine === trialModel.name
          ? "Built-in · explanation unavailable"
          : engine,
      ...(response ? { narrative: response.answer, followUps: response.followUps } : {}),
      routing: cloud?.receipt,
      interpretation: describe(first.plan),
      steps: others.length ? others : undefined,
      synthesis,
    };
  }
  private async answer(userId: string, p: ChatPlan, scope: ChatScope, q: string): Promise<Response> {
    if (p.tool === "monthlyClose") {
      const month = p.start ? monthOf(p.start) : monthOf(today(), -1);
      const close = await this.monthlyClose.list(userId, month);
      const statementCount = close.statements.filter((account) => account.missingDays).length;
      const unmatched = close.unmatched.filter((entry) => !entry.reviewed);
      const duplicates = close.duplicates.filter((group) => !group.reviewed);
      const counts = [
        [statementCount, "bank or card account", " with unverified statement days"],
        [close.pairs.length, "possible transfer match", ""],
        [unmatched.length, "unmatched transfer", ""],
        [duplicates.length, "possible duplicate group", " to review"],
      ] as const;
      const summary = counts.map(([count, name, detail]) =>
        count + " " + name + (count === 1 ? "" : name.endsWith("match") ? "es" : "s") + detail,
      );
      const suffix = "/monthly-close?month=" + month;
      const label = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(close.start));
      return {
        answer: close.statements.length
          ? label + " has " + summary.slice(0, -1).join(", ") + ", and " + summary.at(-1) + "."
          : "I don’t have visible USD bank or credit card accounts to review for " + label + ".",
        detail: "Open Monthly close to see the records and approve any corrections.",
        evidence: [
          item("Statement coverage", "Accounts with unverified days", String(statementCount), suffix + "#statements"),
          item("Transfer review", "Possible matches and unmatched transfers", String(close.pairs.length + unmatched.length), suffix + "#transfers"),
          item("Duplicate review", "Possible duplicate groups", String(duplicates.length), suffix + "#duplicates"),
          ...duplicates.slice(0, 1).flatMap((group) => group.rows.slice(0, 2).map((row) =>
            item(row.description, row.account + " · " + row.date, usd(row.amount), "/transactions?id=" + row.id),
          )),
        ],
        followUps: ["Review the monthly close for this month", "What about the month before?"],
      };
    }
    const day = today(),
      month = p.start?.slice(0, 7) ?? monthOf(day);
    const start = p.start ?? month + "-01",
      end = p.end ?? day;
    const period = start + " to " + end;
    const followUps = financePrompts;
    let bankAccounts: string[] | undefined;
    if (["transactions", "balances", "spending"].includes(p.tool)) {
      if (
        p.account ||
        /\b(?:amex|card|bank|checking|savings|visa|mastercard|account)\b|\b(?:my|on|using) /i.test(q)
      ) {
        const accounts = await this.db.account.findMany({
          where: {
            item: { userId },
            isHidden: false,
            type: { not: "investment" },
          },
          select: {
            id: true,
            name: true,
            item: { select: { institutionName: true } },
          },
        });
        const match = bankReference(
          q,
          p,
          accounts.map((a) => ({
            ...a,
            institutionName: a.item.institutionName,
          })),
        );
        if (match === null)
          return {
            answer:
              "More than one account matches. Which account should I use? Check the names in Accounts or rename accounts with identical names.",
            evidence: [item("Accounts", "Check account names", "", "/accounts")],
            followUps,
          };
        bankAccounts = match;
      }
      if (p.tool === "spending" && (p.account || p.amount || p.term || p.focus === "duplicates")) {
        p.purchasesOnly = true;
        p.start = start;
        p.end = end;
        return this.purchases(userId, p, q, bankAccounts);
      }
    }
    if (p.tool === "transactions" || p.focus === "groceries" || p.focus === "dining")
      return this.purchases(userId, p, q, bankAccounts);
    if (p.tool === "performance") {
      if (p.term)
        return {
          answer:
            "Return estimates use account balances. I can show holdings and gains for a ticker separately.",
          evidence: [],
          followUps: portfolioPrompts,
        };
      if (end > day || start < "1900-01-01")
        return {
          answer: "Choose a period ending today or earlier for investment performance.",
          evidence: [],
          followUps: portfolioPrompts,
        };
      const r = await this.investments.performance(userId, start, end, undefined, p.account);
      const accountLabel = p.account ?? "All accounts";
      const path =
        "/investments?tab=returns&start=" +
        start +
        "&end=" +
        end +
        (p.account
          ? "&account=" +
            r.accounts
              .map((a) => a.id)
              .sort()
              .join(",")
          : "");
      if (!r.accounts.length)
        return {
          answer: "No matching visible USD investment accounts for this calculation.",
          evidence: [],
          followUps: portfolioPrompts,
        };
      const contributions =
        usd(r.deposits) +
        " in recorded deposits and contributions, " +
        usd(r.withdrawals) +
        " in withdrawals.";
      const basis = r.accounts.length === 1 ? r.accounts[0].name : r.accounts.length + " investment accounts";
      const explanation =
        r.change === null
          ? "Missing opening or closing balances. Check " + r.openingDate + " and " + end + "."
          : r.unknownCount
            ? "Balance change " +
              usd(r.change) +
              ". Review " +
              r.unknownCount +
              " unclear movements before estimating a return."
            : (r.fundingCount
                ? "Estimated gain/loss "
                : "Assuming no deposits or withdrawals, estimated gain/loss ") +
              usd(r.gain!) +
              (r.returnPercent === null
                ? ". No reliable percentage for this capital base."
                : " (" + r.returnPercent + "%).");
      return {
        metric:
          r.returnPercent === null
            ? undefined
            : {
                name: "return",
                value: String(r.returnPercent),
                label: accountLabel + " · " + period,
                unit: "percent",
              },
        answer: basis + " · " + period + ". " + explanation + " " + contributions,
        detail:
          "Modified Dietz estimate using recorded end-of-day funding. Check statements for missing transfers." +
          (r.provisional ? " The ending balance is provisional." : ""),
        evidence: [
          item("Opening balance", r.openingDate, r.opening === null ? "Missing" : usd(r.opening), path),
          item("Net funding", period, usd(r.netFunding), path),
          item("Closing balance", end, r.closing === null ? "Missing" : usd(r.closing), path),
        ],
        followUps: ["What about last month?", "Show my Roth IRA return this year", "Review tax losses"],
      };
    }
    if (p.tool === "alerts") {
      const { alerts, date } = await this.alerts.list(userId);
      return {
        answer: alerts.length
          ? alerts.length + (alerts.length === 1 ? " current alert to review." : " current alerts to review.")
          : "No alerts under your current settings.",
        detail:
          "As of " +
          date +
          ". Check statements before making payments. Recurring estimates and minimums may overlap.",
        evidence: [
          ...alerts
            .slice(0, 10)
            .map((a) =>
              item(
                a.title,
                a.note + (a.date ? " · " + a.date : ""),
                a.value === null ? "Review" : usd(a.value),
                a.href,
              ),
            ),
          item("Alert settings", "Balance, due dates, budgets and prices", "Open", "/settings?tab=alerts"),
        ],
        followUps: [
          "Which bills are due in the next 7 days?",
          "Am I over budget?",
          "How am I doing overall financially?",
        ],
      };
    }
    if (p.tool === "overall") return this.overall(userId);
    if (p.tool === "worth") {
      const w = await this.totals.netWorth(userId, true);
      if (p.end && p.end < day) {
        const prior = w.series
          ?.slice()
          .reverse()
          .find((s) => s.date <= p.end!);
        return {
          answer: prior
            ? "The last recorded account total on or before " +
              p.end +
              " was " +
              usd(prior.netWorth) +
              " on " +
              prior.date +
              "."
            : "I don’t have a snapshot that early.",
          detail: "Historical totals exclude manual entries.",
          evidence: prior ? [item("Net worth", prior.date, usd(prior.netWorth), "/net-worth")] : [],
          followUps,
        };
      }
      const prior = w.series
        ?.slice()
        .reverse()
        .find((s) => s.date < month + "-01");
      return {
        answer:
          "Your current net worth is " +
          usd(w.netWorth) +
          ". Assets total " +
          usd(w.assets) +
          " and liabilities total " +
          usd(w.liabilities) +
          ".",
        detail: "Visible USD balances and manual entries. The account trend excludes manual entries.",
        evidence: prior ? [item("Account history", prior.date, usd(prior.netWorth), "/net-worth")] : [],
        followUps,
      };
    }
    if (p.tool === "balances") {
      const rows = await this.db.account.findMany({
        where: {
          item: { userId },
          isHidden: false,
          currency: "USD",
          ...(bankAccounts
            ? { id: { in: bankAccounts } }
            : p.account
              ? {
                  OR: [
                    {
                      name: {
                        contains: escapeLike(p.account),
                        mode: "insensitive",
                      },
                    },
                    {
                      subtype: {
                        contains: escapeLike(p.account),
                        mode: "insensitive",
                      },
                    },
                    {
                      item: {
                        institutionName: {
                          contains: escapeLike(p.account),
                          mode: "insensitive",
                        },
                      },
                    },
                  ],
                }
              : {}),
        },
      });
      return {
        metric:
          rows.length === 1 && rows[0].currentBalance
            ? {
                name: "balance",
                value: rows[0].currentBalance.toString(),
                label: rows[0].name,
                unit: "USD",
              }
            : undefined,
        answer: rows.length
          ? "Here are the latest reported USD balances. Debt balances are amounts owed."
          : "No matching USD accounts found.",
        evidence: rows.map((a) =>
          item(
            a.name,
            a.type + " · " + (a.subtype ?? ""),
            a.currentBalance ? usd(a.currentBalance) : "Unknown",
            "/accounts",
          ),
        ),
        followUps,
      };
    }
    if (p.tool === "budgets") {
      const { budgets } = await this.budgets.list(userId, month);
      const matches = budgets.filter((b) => !p.category || p.category === b.category);
      return {
        metric:
          matches.length === 1
            ? {
                name: "Budget remaining",
                label: label(matches[0].category) + " · " + month,
                value: matches[0].remaining,
                unit: "USD",
              }
            : undefined,
        answer: matches.length
          ? matches.filter((b) => b.percentUsed > 100).length +
            " of " +
            matches.length +
            " spending limits exceeded for " +
            month +
            "."
          : "No matching budgets for " + month + ".",
        evidence: matches.map((b) =>
          item(
            label(b.category),
            usd(b.spent) + " spent of " + usd(b.monthlyLimit),
            usd(b.remaining) + " left",
            "/budgets?month=" + month,
          ),
        ),
        followUps,
      };
    }
    if (p.tool === "goals") {
      const goals = (await this.goals.list(userId)).filter((g) => g.currency === "USD");
      return {
        answer: goals.length ? "Here is your progress toward each goal." : "No USD goals to show yet.",
        evidence: goals.map((g) =>
          item(
            g.name,
            (g.currentAmount === null ? "Unknown" : usd(g.currentAmount)) +
              " of " +
              usd(g.targetAmount) +
              (g.monthlyPace ? " · " + usd(g.monthlyPace) + "/month before interest" : ""),
            g.progressPercent === null ? "Balance unavailable" : g.progressPercent.toFixed(1) + "%",
            "/goals",
          ),
        ),
        followUps,
      };
    }
    if (p.tool === "payoff") {
      const [accounts, { liabilities }] = await Promise.all([
        this.db.account.findMany({
          where: {
            item: { userId },
            isHidden: false,
            currency: "USD",
            type: { in: ["credit", "loan"] },
          },
          select: { type: true, id: true, name: true, currentBalance: true },
        }),
        this.debt.listLiabilities(userId),
      ]);
      return debtAnswer(p, accounts, liabilities, day);
    }
    if (p.tool === "bills") {
      const [{ outflows, totals }, liabs] = await Promise.all([
        this.recurring.listRecurring(userId, { activeOnly: true }),
        this.debt.listLiabilities(userId),
      ]);
      if (p.start && p.end) {
        // Show only dated obligations. A prediction is not proof of payment.
        const due = [
          ...liabs.liabilities
            .filter((l) => l.currency === "USD")
            .map((l) => ({
              title: l.accountName,
              date: l.nextPaymentDueDate,
              value: l.minimumPaymentAmount,
              href: "/liabilities",
              label: "Minimum due",
            })),
          ...outflows
            .filter((o) => o.currency === "USD")
            .map((o) => ({
              title: o.merchantName ?? o.description,
              date: o.predictedNextDate,
              value: o.expectedAmount ?? o.lastAmount ?? o.averageAmount,
              href: "/recurring",
              label: "Estimated",
            })),
        ]
          .filter((e) => e.date && e.date >= start && e.date <= end)
          .sort((a, b) => a.date!.localeCompare(b.date!));
        return {
          answer: due.length
            ? due.length + " dated payments from " + period + "."
            : "No dated payments found from " + period + ".",
          detail:
            "Next known dates only. Estimates use the last or average amount. Bank payments and recurring bills may overlap. Check for payments already made.",
          evidence: due
            .slice(0, 20)
            .map((row) =>
              item(row.title, row.label + " · " + row.date, row.value ? usd(row.value) : "Unknown", row.href),
            ),
          followUps,
        };
      }
      return {
        answer:
          "Active recurring USD payments average " +
          usd(totals.monthlyOutflow) +
          " a month. Reported debt minimums total " +
          usd(liabs.totals.minimumPaymentDue) +
          ".",
        detail: "Estimates can overlap. Check statement dates before scheduling payments.",
        evidence: [
          ...liabs.liabilities
            .filter((b) => b.currency === "USD")
            .map((b) =>
              item(
                b.accountName,
                "Due " + (b.nextPaymentDueDate ?? "date unknown"),
                b.minimumPaymentAmount ? usd(b.minimumPaymentAmount) : "Unknown",
                "/liabilities",
              ),
            ),
          ...outflows
            .filter((o) => o.currency === "USD")
            .slice(0, 10)
            .map((o) =>
              item(
                o.merchantName ?? o.description,
                o.predictedNextDate ?? o.frequency,
                o.monthlyEstimate ? usd(o.monthlyEstimate) + "/mo" : "Unknown",
                "/recurring",
              ),
            ),
        ],
        followUps,
      };
    }
    if (["overview", "income", "spending"].includes(p.tool)) {
      if (start > day)
        return {
          answer: "No future spending history is available. Try a cash-flow forecast.",
          evidence: [],
          followUps: ["Project my savings for 12 months"],
        };
      const review = await this.totals.review(userId, month);
      const standard = start === review.start && end === review.end;
      const flows = standard
        ? review.hasData
          ? [review.current]
          : []
        : await this.totals.cashFlow(userId, start, end);
      if (!flows.length)
        return {
          answer: "No posted income or spending found from " + period + ".",
          evidence: [],
          followUps,
        };
      const income = flows.reduce((v, r) => v.plus(r.income), new D(0)),
        spend = flows.reduce((v, r) => v.plus(r.outflow), new D(0));
      const net = income.minus(spend);
      const categories = standard
        ? review.categories.filter((c) => Number(c.amount) !== 0)
        : await this.totals.spendingByCategory(userId, start, end);
      if (p.focus === "merchants" || /top merchants?|where.*shop|which stores?/i.test(q)) {
        const merchants = standard ? review.merchants : await this.totals.topMerchants(userId, start, end);
        return {
          answer: "Your largest merchants by net spending for " + period + ".",
          evidence: merchants.map((m) =>
            item(
              m.name,
              m.count + " posted",
              usd(m.amount),
              "/transactions?report=expense&merchant=" +
                encodeURIComponent(m.name) +
                "&start=" +
                start +
                "&end=" +
                end,
            ),
          ),
          followUps,
        };
      }
      const filtered = categories.filter((c) => !p.category || c.category === p.category);
      const metric = {
        name: p.category ?? p.tool,
        value:
          p.tool === "income"
            ? income.toString()
            : p.category
              ? String(filtered[0]?.amount ?? 0)
              : p.tool === "spending"
                ? spend.toString()
                : net.toString(),
        label: period,
        unit: "USD" as const,
      };
      let answer =
        p.tool === "income"
          ? "Income was " + usd(income) + "."
          : p.category
            ? "Net " + label(p.category) + " spending was " + usd(filtered[0]?.amount ?? "0") + "."
            : "You received " +
              usd(income) +
              " and spent " +
              usd(spend) +
              ", leaving " +
              usd(net) +
              "." +
              (income.gt(0) ? " That’s " + net.div(income).times(100).toFixed(1) + "% of income." : "");
      if (p.average) {
        const monthly = new D(metric.value).div(flows.length);
        metric.value = monthly.toFixed(2);
        metric.name += " monthly average";
        answer =
          "Average monthly " +
          (p.category ? label(p.category) + " spending" : p.tool === "overview" ? "net cash flow" : p.tool) +
          " was " +
          usd(monthly) +
          " across " +
          flows.length +
          " months with posted activity, including partial months. " +
          answer;
      }
      if (standard && review.hasPrevious && p.category) {
        const line = review.categories.find((c) => c.category === p.category);
        const before = new D(line?.previous ?? 0);
        const delta = new D(line?.amount ?? 0).minus(before);
        answer +=
          " From " +
          review.prevStart +
          " to " +
          review.prevEnd +
          " it was " +
          usd(before) +
          ". " +
          (delta.isZero()
            ? "No change."
            : usd(delta.abs()) + (delta.lt(0) ? " less" : " more") + " this period.");
        const path = "/transactions?report=expense&category=" + encodeURIComponent(p.category);
        return {
          answer,
          metric,
          detail: "Bank category totals include refunds and manual edits.",
          evidence: [
            item(label(p.category), period, usd(line?.amount ?? 0), path + "&start=" + start + "&end=" + end),
            item(
              label(p.category),
              review.prevStart + " to " + review.prevEnd,
              usd(before),
              path + "&start=" + review.prevStart + "&end=" + review.prevEnd,
            ),
          ],
          followUps,
        };
      }
      if (standard && review.hasPrevious && p.tool === "income" && /compar|change|versus|vs\b/i.test(q)) {
        answer +=
          " From " +
          review.prevStart +
          " to " +
          review.prevEnd +
          " it was " +
          usd(review.previous.income) +
          ".";
      }
      if (standard && review.hasPrevious && !p.category && p.tool !== "income") {
        const delta = spend.minus(review.previous.outflow);
        const driver = review.categories
          .map((c) => ({
            category: c.category,
            delta: new D(c.amount).minus(c.previous),
          }))
          .sort((a, b) => b.delta.abs().comparedTo(a.delta.abs()))[0];
        answer +=
          " Spending changed by " +
          usd(delta) +
          " compared with " +
          review.prevStart +
          " to " +
          review.prevEnd +
          ".";
        if (driver && !driver.delta.isZero())
          answer += " The largest change was " + label(driver.category) + " (" + usd(driver.delta) + ").";
      }
      return {
        answer,
        metric,
        detail: period + " · Posted USD, excluding transfers and card payments marked as such.",
        evidence:
          p.tool === "income"
            ? flows
                .slice(-8)
                .map((f) =>
                  item(
                    f.month,
                    "Income",
                    usd(f.income),
                    "/transactions?report=income&start=" +
                      (start.slice(0, 7) === f.month ? start : f.month + "-01") +
                      "&end=" +
                      (end.slice(0, 7) === f.month ? end : lastDay(f.month)),
                  ),
                )
            : [
                ...(standard && p.tool === "overview"
                  ? [item("Monthly report", month + " · Net cash flow", usd(net), "/report?month=" + month)]
                  : []),
                ...filtered
                  .slice(0, 7)
                  .map((c) =>
                    item(
                      label(c.category),
                      "Net spending",
                      usd(c.amount),
                      "/transactions?report=expense&category=" +
                        encodeURIComponent(c.category) +
                        "&start=" +
                        start +
                        "&end=" +
                        end,
                    ),
                  ),
              ],
        followUps: ["What about last month?", "Am I over budget?", "What is my net worth?"],
      };
    }
    if (p.tool === "help")
      return {
        answer:
          p.clarify === "date"
            ? "Which dates should I use? Enter a valid day or a start and end date in order, such as 2024-02-01 through 2024-02-29."
            : p.clarify === "currency"
              ? "I can analyze USD records. To review activity in another currency, open Transactions and check the original statement."
              : scope === "portfolio"
                ? "I can review holdings, returns, deposits, risk, scenarios and tax lots. I can’t place orders."
                : "I can look up your financial records and compare spending, balances and investments. I can’t move money or change records.",
        evidence: [],
        followUps: scope === "portfolio" ? portfolioPrompts : financePrompts,
      };
    return this.portfolio(userId, p, q);
  }

  private async purchases(
    userId: string,
    p: ChatPlan,
    q: string,
    bankAccounts?: string[],
  ): Promise<Response> {
    const lookup = p.tool === "transactions";
    const filters: Prisma.Sql[] = [Prisma.sql`kind NOT IN ('currency','duplicate')`];
    if (bankAccounts) {
      filters.push(
        Prisma.sql`account_id IN (${Prisma.join(bankAccounts.map((id) => Prisma.sql`${id}::uuid`))})`,
      );
    } else if (p.account) {
      const account = "%" + escapeLike(p.account) + "%";
      filters.push(
        Prisma.sql`(account_name ILIKE ${account} OR subtype ILIKE ${account} OR institution_name ILIKE ${account})`,
      );
    }
    if (p.term) {
      const pattern = "%" + escapeLike(p.term) + "%";
      filters.push(
        Prisma.sql`(merchant ILIKE ${pattern} OR name ILIKE ${pattern} OR note ILIKE ${pattern} OR ${p.term}=ANY(tags))`,
      );
    }
    if (p.purchasesOnly) filters.push(Prisma.sql`kind='expense'`);
    if (p.category) filters.push(Prisma.sql`category=${p.category}`);
    if (p.focus === "groceries" || p.focus === "dining") {
      // Never silently substitute the parent Food & Drink category. Explicit
      // tags win. Imported data can lack a detailed institution category.
      filters.push(Prisma.sql`CASE
        WHEN 'groceries'=ANY(tags) THEN 'groceries'
        WHEN 'dining'=ANY(tags) THEN 'dining'
        WHEN detailed ILIKE '%GROCER%' THEN 'groceries'
        WHEN detailed ~* '(RESTAURANT|COFFEE|FAST_FOOD|BAR|CAFE)' THEN 'dining'
        WHEN merchant ~* '(grocery|groceries|supermarket|whole foods|trader joe|safeway|wegmans|kroger|publix|food lion|aldi|sprouts|fresh market|instacart)' THEN 'groceries'
        WHEN merchant ~* '(coffee|café|cafe|pizza|burger|restaurant|kitchen|bistro|grill|diner|bakery|shake shack|sweetgreen|starbucks|cava|chipotle|doordash|uber eats|grubhub)' THEN 'dining'
      END = ${p.focus}`);
    }
    if (p.time)
      filters.push(
        Prisma.sql`purchase_time IS NOT NULL AND abs(extract(epoch from (purchase_time::time-${p.time}::time)))<=1800`,
      );
    if (p.amount) {
      const amount = new D(p.amount);
      if (p.comparison === "between" && p.upper) {
        if (amount.gt(p.upper))
          return {
            answer: "The lower amount exceeds the upper amount. Enter the smaller amount first.",
            evidence: [],
            followUps: financePrompts,
          };
        filters.push(Prisma.sql`abs(original_amount) BETWEEN ${amount}::numeric AND ${p.upper}::numeric`);
      } else {
        const op =
          p.comparison === "gt"
            ? Prisma.sql`>`
            : p.comparison === "gte"
              ? Prisma.sql`>=`
              : p.comparison === "lt"
                ? Prisma.sql`<`
                : p.comparison === "lte"
                  ? Prisma.sql`<=`
                  : Prisma.sql`=`;
        filters.push(Prisma.sql`abs(original_amount) ${op} ${amount}::numeric`);
      }
      if (p.comparison && p.focus !== "refunds") filters.push(Prisma.sql`original_amount>0`);
    }
    if (p.focus === "refunds" || (/refund|credits?\b/i.test(q) && !q.toLowerCase().includes("credit card")))
      filters.push(Prisma.sql`kind='expense' AND amount<0`);
    if (/latest|recent/i.test(q) && !p.start && !p.end && !p.term) {
      p.start = plusDays(today(), -29);
      p.end = today();
    }
    const largest = p.focus === "biggest" || /largest|biggest|most expensive/i.test(q);
    type Purchase = {
      id: string;
      merchant: string;
      date: Date;
      authorized_date: Date | null;
      purchase_time: string | null;
      account_name: string;
      note: string | null;
      categories: string;
      amount: Prisma.Decimal;
      pending: boolean;
      matches: number;
      active_months: number;
      total: Prisma.Decimal | null;
    };
    const records = await this.db.$queryRaw<Purchase[]>`
      ${ledger(userId, p.start, p.end, undefined, { lookup })}, matches AS (
        SELECT id,merchant,account_id,original_amount,date,authorized_date,purchase_time,account_name,note,pending,
          string_agg(DISTINCT category,', ') AS categories,sum(amount) amount
        FROM ledger WHERE ${Prisma.join(filters, " AND ")}
        GROUP BY id,merchant,account_id,original_amount,date,authorized_date,purchase_time,account_name,note,pending
      ), candidates AS (
        SELECT *, count(*) FILTER (WHERE NOT pending) OVER (PARTITION BY account_id,lower(trim(merchant)),date,original_amount) AS same_day
        FROM matches
      )
      SELECT *, (count(*) FILTER (WHERE NOT pending) OVER ())::int AS matches,
        (SELECT count(distinct date_trunc('month',date))::int FROM matches WHERE NOT pending) AS active_months,
        sum(amount) FILTER (WHERE NOT pending) OVER () AS total
      FROM candidates ${p.focus === "duplicates" ? Prisma.sql`WHERE NOT pending AND same_day>1 AND original_amount>0` : Prisma.empty} ORDER BY ${largest ? Prisma.sql`amount DESC,` : Prisma.empty} date DESC,purchase_time DESC NULLS LAST,id DESC LIMIT 25`;
    const details = [
      describe(p),
      lookup ? "Search matches purchase or posting date." : "Spending uses posting dates.",
      ["groceries", "dining"].includes(p.focus ?? "")
        ? "Estimate from food tags, detailed categories and recognizable merchants. Unclassified food omitted."
        : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (!records.length)
      return {
        answer:
          (p.focus === "duplicates"
            ? "No repeated posted charges for the same amount at the same merchant on the same account and day."
            : "No matching transactions found.") +
          (p.time ? " Only records with a reported time can match. Try just the date." : ""),
        detail: details,
        evidence: [],
        followUps: financePrompts,
      };
    const first = records[0],
      sum = first.total ?? new D(0);
    let answer =
      first.matches +
      " posted match" +
      (first.matches === 1 ? "" : "es") +
      " with a net " +
      (sum.lt(0) ? "inflow" : "outflow") +
      " of " +
      usd(sum.abs()) +
      ".";
    if (records.length === 1)
      answer =
        first.merchant +
        " · " +
        usd(first.amount.abs()) +
        (first.amount.lt(0) ? " in" : " out") +
        " on " +
        first.account_name +
        ". " +
        (first.pending ? "Pending as of " : "Posted ") +
        first.date.toISOString().slice(0, 10) +
        "." +
        (first.note ? " " + first.note : "");
    if (p.focus === "duplicates")
      answer =
        first.matches +
        " posted charges share a merchant, account, posting day and amount with another charge. Review the receipts. These may be separate purchases.";
    const average = p.average && first.active_months ? sum.div(first.active_months) : undefined;
    const metricLabel = [
      p.term ?? p.focus ?? "Matches",
      p.account,
      p.start,
      p.end && p.end !== p.start ? p.end : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (p.focus === "groceries" || p.focus === "dining")
      answer =
        "Estimated " +
        p.focus +
        " spending · " +
        usd(sum) +
        " across " +
        first.matches +
        " posted transactions.";
    if (average)
      answer =
        "Monthly average " +
        usd(average) +
        " across " +
        first.active_months +
        " months with posted matches. " +
        answer;
    return {
      metric: first.matches
        ? {
            name: average ? "monthly average" : "net purchases",
            value: average?.toFixed(2) ?? sum.toString(),
            label: metricLabel,
            unit: "USD",
          }
        : undefined,
      answer,
      detail: [
        details,
        "USD · Pending excluded from totals." +
          (first.matches > records.length ? " Showing the first " + records.length + " records." : ""),
      ]
        .filter(Boolean)
        .join(" · "),
      evidence: records.map((t) =>
        item(
          t.merchant,
          [
            (t.authorized_date ?? t.date).toISOString().slice(0, 10),
            t.purchase_time,
            t.account_name,
            t.pending ? "Pending" : label(t.categories),
          ]
            .filter(Boolean)
            .join(" · "),
          usd(t.amount.negated()),
          "/transactions?id=" + t.id,
        ),
      ),
      followUps: ["What about last month?", "What did I spend on food?", "Show my recurring payments"],
    };
  }

  private async overall(userId: string): Promise<Response> {
    const [r, w, manual] = await Promise.all([
      this.totals.report(userId),
      this.totals.netWorth(userId, false),
      this.db.manualAsset.count({ where: { userId, currency: "USD" } }),
    ]);
    const month = r.start.slice(0, 7),
      href = "/report?month=" + month;
    const rows = r.balances.accounts;
    const known = rows.filter((a) => a.closing !== null).length,
      missing = rows.length - known;
    if (!rows.length && !manual && !r.rolling.months.length)
      return {
        answer:
          "I need a USD account or asset to summarize your finances. Start by adding a balance and some statement history.",
        evidence: [item("Import accounts", "Bank, credit card or brokerage", "Open", "/import")],
        followUps: financePrompts,
      };
    const evidence: ChatAnswer["evidence"] = [];
    const answer: string[] = [],
      detail: string[] = [];
    if (known || manual) {
      answer.push("Your " + (missing ? "partial " : "") + "net worth is " + usd(w.netWorth) + ".");
      evidence.push(
        item("Net worth", "Visible USD balances and manual entries", usd(w.netWorth), "/net-worth"),
        item("Assets", "Latest recorded values", usd(w.assets), "/accounts"),
        item("Liabilities", "Including manual debts", usd(w.liabilities), "/net-worth"),
      );
    }
    if (missing) detail.push(missing + " account balances are missing.");
    if (r.rolling.months.length) {
      const n = r.rolling.months.length;
      answer.push(
        "Across " +
          n +
          (n === 1 ? " month" : " months") +
          " with activity since " +
          r.rolling.start +
          ", you received " +
          usd(r.rolling.income) +
          " and spent " +
          usd(r.rolling.outflow) +
          (r.rolling.savingsRate !== null ? " for a " + r.rolling.savingsRate + "% savings rate." : "."),
      );
      evidence.push(item("Net cash flow", r.rolling.start + " to " + r.end, usd(r.rolling.net), href));
      if (n < 12) detail.push("Months without recorded income or spending are omitted.");
    }
    if (r.hasData) {
      answer.push("This month’s net cash flow is " + usd(r.current.net) + ".");
      evidence.push(item("Monthly report", r.start + " to " + r.end, usd(r.current.net), href));
    } else detail.push("No income or spending recorded this month.");
    const over = r.budgets
      .filter((b) => Number(b.remaining) < 0)
      .sort((a, b) => Number(a.remaining) - Number(b.remaining));
    if (over.length) {
      const first = over[0];
      detail.push(
        "Largest budget overrun is " +
          label(first.category) +
          ", " +
          usd(new D(first.remaining).abs()) +
          " over.",
      );
      evidence.push(
        item("Budget overruns", month, over.length + " of " + r.budgets.length, "/budgets?month=" + month),
      );
    }
    if (r.investments) {
      const p = r.investments;
      if (p.gain !== null)
        evidence.push(
          item(
            "Investment gain / loss",
            "This month · estimated",
            usd(p.gain),
            "/investments?tab=returns&start=" + p.start + "&end=" + p.end,
          ),
        );
      if (p.returnPercent !== null)
        detail.push(
          "Portfolio return this month is an estimated " + p.returnPercent + "% using recorded funding.",
        );
      else detail.push("Check investment history for missing balances or funding.");
    }
    if (r.uncategorized) detail.push(r.uncategorized + " entries need a category.");
    return {
      answer: answer.join(" ") || "No current balances or transactions available.",
      detail: detail.join(" ") || "Based on visible USD accounts and posted transactions.",
      evidence,
      followUps: [
        "How am I doing this month?",
        "Am I over budget?",
        "How did my investments perform last month?",
      ],
    };
  }

  private async portfolio(userId: string, p: ChatPlan, q: string): Promise<Response> {
    const review = await this.investments.review(
      userId,
      p.tool === "allocation" ? p.amount : "0",
      p.tool === "allocation" && p.avoidLosses ? "losses" : (p.exclude ?? []),
    );
    const { holdings } = await this.investments.listHoldings(userId);
    const symbol = securityReference(q, [
      ...holdings.map((h) => h.security),
      ...review.recentSales.map((s) => ({
        tickerSymbol: s.symbol,
        name: null,
      })),
    ]);
    if (symbol) {
      p.term = symbol;
    }
    const followUps = portfolioPrompts;
    const matches = (symbol?: string | null) => !p.term || symbol?.toUpperCase() === p.term;
    if (p.tool === "recentSales") {
      const sales = review.recentSales.filter((sale) => matches(sale.symbol));
      const unknown = sales.filter((sale) => sale.grossLoss === null).length;
      const nearby = sales.filter((sale) => sale.purchases.length).length;
      return {
        answer: sales.length
          ? sales.length +
            (sales.length === 1
              ? " recent taxable sale needs review."
              : " recent taxable sales need review.") +
            " I found nearby purchases for " +
            nearby +
            " and incomplete sale history for " +
            unknown +
            "."
          : "I found no matching taxable sales with an estimated loss or incomplete history in the current 30-day lookback.",
        detail:
          "Based on visible accounts through " +
          review.asOf +
          ". These are FIFO estimates before adjustments. Verify your actual sold lots, substantially identical purchases, IRA activity and reinvestments with your broker. This cannot establish whether a loss is deductible.",
        evidence: sales.length
          ? sales
              .slice(0, 10)
              .map((sale) =>
                item(
                  (sale.symbol ?? "Unknown symbol") + " · " + sale.account,
                  "Sold " +
                    sale.sold +
                    " · Check through " +
                    sale.windowEnd +
                    (sale.purchases[0]
                      ? " · " + sale.purchases[0].account + " purchase " + sale.purchases[0].date
                      : ""),
                  sale.grossLoss === null ? "Verify basis" : "−" + usd(sale.grossLoss),
                  "/investments?tab=tax",
                ),
              )
          : [item("Review taxable lots", "Hypothetical sale today", "Open", "/investments?tab=tax")],
        followUps: ["Review tax losses", "Show my realized gains this year", "What if I contribute $500?"],
      };
    }
    if (p.tool === "losses") {
      const rows = review.losses.filter((r) => matches(r.symbol));
      const total = rows.reduce((s, l) => s.plus(l.loss), new D(0));
      const warnings = rows.filter((r) => r.purchases.length).length;
      return {
        metric: rows.length
          ? {
              name: "Unrealized losses",
              value: total.toFixed(2),
              unit: "USD",
              label: p.term ?? "Taxable holdings",
            }
          : undefined,
        answer: rows.length
          ? usd(total) +
            " of unrealized losses across " +
            rows.length +
            (rows.length === 1 ? " taxable lot or position. " : " taxable lots or positions. ") +
            warnings +
            (warnings === 1 ? " has" : " have") +
            " nearby purchases to review."
          : "No matching unrealized losses found in the taxable positions I could assess.",
        detail:
          "Review " +
          review.windowStart +
          " through " +
          review.windowEnd +
          " across all accounts, including IRAs and reinvestments. Same-symbol checks are incomplete. Verify lots and substantially identical purchases with a tax professional.",
        evidence: rows
          .slice(0, 10)
          .map((r) =>
            item(
              r.symbol + " · " + r.account,
              (r.acquired ?? "Acquired date unknown") +
                " · " +
                (r.purchases[0]
                  ? "Check " + r.purchases[0].account + " purchase " + r.purchases[0].date
                  : "Verify wash-sale window"),
              "−" + usd(r.loss),
              "/investments?tab=tax",
            ),
          ),
        followUps: [
          "Check recent wash-sale windows",
          "What if I contribute $500?",
          "Show my Roth IRA holdings",
        ],
      };
    }
    if (p.tool === "allocation") {
      if (p.account) {
        const held = scopedHoldings(review, holdings, p);
        const total = sum(held.map((h) => h.value!));
        const rows = held.filter((h) => !p.term || matches(h.security.tickerSymbol));
        if (p.amount)
          return {
            answer:
              "Targets are set for the whole portfolio. Ask for an all-account contribution or a weight within this account.",
            evidence: [],
            followUps: ["What if I contribute $500?", "Show my Roth IRA holdings"],
          };
        if (!rows.length || !total.gt(0))
          return {
            answer: "No matching priced positions in this account.",
            evidence: [],
            followUps: portfolioPrompts,
          };
        const selected = sum(rows.map((h) => h.value!));
        const weight = selected.mul(100).div(total).toFixed(2);
        const account = p.account === "roth" ? "Roth IRA" : p.account;
        return {
          metric: p.term ? { name: "weight", label: account, value: weight, unit: "percent" } : undefined,
          answer: p.term
            ? p.term +
              " represents " +
              weight +
              "% of " +
              account +
              " positions (" +
              usd(selected) +
              " of " +
              usd(total) +
              ")."
            : "Priced positions in " + account + " total " + usd(total) + ".",
          detail:
            "Weights use only the selected account group and include recorded cash positions. Portfolio targets apply across accounts.",
          evidence: rows
            .slice(0, 14)
            .map((h) =>
              item(
                h.security.tickerSymbol ?? "Position",
                usd(h.value!),
                new D(h.value!).mul(100).div(total).toFixed(2) + "%",
                "/investments",
              ),
            ),
          followUps: portfolioPrompts,
        };
      }
      const rows = review.allocation;
      const overlap = rows.filter(
        (row) =>
          Number(row.contribution) > 0 && review.recentSales.some((sale) => sale.symbol === row.symbol),
      );
      const funded = Number(p.amount) > 0;
      const top = rows.find((row) => Number(row.value) > 0) ?? (funded ? rows[0] : undefined);
      const selected = p.term && rows.find((r) => matches(r.symbol));
      if (p.term && !selected)
        return {
          answer: "No matching position or target for " + p.term + ".",
          evidence: [],
          followUps,
        };
      if (
        !selected &&
        !funded &&
        (/drift|target|difference|underweight|overweight|rebalanc/i.test(q) ||
          p.focus === "overweight" ||
          p.focus === "underweight")
      ) {
        if (!rows.length || rows[0].target === null)
          return {
            answer: "Set your target weights in Allocation to compare them with your holdings.",
            evidence: [item("Set targets", "Allocation", "Open", "/investments?tab=allocation")],
            followUps,
          };
        const sorted = rows
          .map((row) => ({
            ...row,
            delta: new D(row.percent).minus(row.target!),
          }))
          .sort((a, b) => b.delta.abs().comparedTo(a.delta.abs()));
        if (p.focus === "overweight" || p.focus === "underweight") {
          const filtered = sorted.filter((r) => (p.focus === "overweight" ? r.delta.gt(0) : r.delta.lt(0)));
          return {
            answer: filtered.length
              ? filtered.map((r) => r.symbol).join(", ") +
                " " +
                (filtered.length === 1 ? "is" : "are") +
                " " +
                (p.focus === "overweight" ? "above" : "below") +
                " target."
              : "No positions are " + p.focus + ".",
            detail: "Current weights compared with your saved targets, in percentage points.",
            evidence: filtered
              .slice(0, 20)
              .map((r) =>
                item(
                  r.symbol,
                  r.percent + "% now · " + r.target + "% target",
                  (r.delta.gt(0) ? "+" : "") + r.delta.toFixed(2) + " pp",
                  "/investments?tab=allocation",
                ),
              ),
            followUps: portfolioPrompts,
          };
        }
        const gap = sorted[0];
        const answer = gap.delta.isZero()
          ? "All weights match your targets to two decimals."
          : gap.symbol +
            " is furthest from its target at " +
            gap.percent +
            "% versus " +
            gap.target +
            "% (" +
            gap.delta.abs().toFixed(2) +
            " percentage points " +
            (gap.delta.gt(0) ? "above" : "below") +
            ").";
        return {
          answer,
          detail:
            "Difference between today's portfolio and your saved targets, before trading costs or taxes.",
          evidence: sorted
            .slice(0, 10)
            .map((row) =>
              item(
                row.symbol,
                row.percent + "% now · " + row.target + "% target",
                usd(row.gap ?? 0) + " gap",
                "/investments?tab=allocation",
              ),
            ),
          followUps: ["What if I contribute $500?", "Review tax losses"],
        };
      }
      const basisRows = selected
        ? scopedHoldings(review, holdings, p).filter(
            (h) => matches(h.security.tickerSymbol) && h.costBasis !== null,
          )
        : [];
      const tickerAnswer = selected
        ? selected.symbol +
          " makes up " +
          selected.percent +
          "% of the portfolio (" +
          usd(selected.value) +
          ")." +
          (basisRows.length ? " Known basis " + usd(sum(basisRows.map((h) => h.costBasis!))) + "." : "") +
          (selected.target === null
            ? " No target has been set."
            : " Your target is " +
              selected.target +
              "%." +
              (funded
                ? " The model assigns " +
                  usd(selected.contribution ?? 0) +
                  " of " +
                  usd(p.amount!) +
                  " to it."
                : ""))
        : null;
      return {
        metric: selected
          ? {
              name: "weight",
              value: String(selected.percent),
              unit: "percent",
              label: selected.symbol,
            }
          : undefined,
        answer:
          tickerAnswer ??
          (!top
            ? "There are no priced positions yet."
            : funded
              ? top.target === null
                ? "Save target weights first to model a contribution."
                : "Here’s how " +
                  usd(p.amount!) +
                  " would be spread across below-target holdings without selling."
              : top.symbol +
                " is the largest exposure at " +
                top.percent +
                "%. The top three tickers make up " +
                rows
                  .slice(0, 3)
                  .reduce((s, r) => s + r.percent, 0)
                  .toFixed(1) +
                "%."),
        scenario: funded
          ? {
              contribution: review.contribution,
              skipSymbols: review.skipSymbols,
            }
          : undefined,
        detail: [
          "Across visible, priced USD long positions. Funds can overlap. Amounts use your own targets.",
          p.avoidLosses
            ? review.skipSymbols.length
              ? "The model skips " +
                review.skipSymbols.join(", ") +
                " based on estimated losses in holdings and recent sales."
              : "No target tickers matched the tax-loss review."
            : "",
          overlap.length
            ? "Check recent sales of " +
              overlap.map((r) => r.symbol).join(", ") +
              " before modeling a repurchase. See Tax review for timing and missing basis."
            : "",
          funded && Number(review.unassigned) > 0 ? usd(review.unassigned) + " remains unassigned." : "",
        ]
          .filter(Boolean)
          .join(" "),
        evidence: rows
          .filter((r) => matches(r.symbol))
          .slice(0, 10)
          .map((r) =>
            item(
              r.symbol,
              r.percent + "% now" + (r.target !== null ? " · " + r.target + "% target" : ""),
              funded && r.contribution !== null ? "+" + usd(r.contribution) : usd(r.value),
              "/investments?tab=allocation",
            ),
          ),
        followUps: [
          funded && !p.avoidLosses ? "Skip tickers with taxable losses" : "What if I contribute $500?",
          overlap.length ? "Check recent wash-sale windows" : "Review tax losses",
        ],
      };
    }
    const accounts = review.accounts.filter((a) => matchingAccount(a, p.account));
    if (p.tool === "activity") {
      const dividends = p.activityType === "dividends",
        realized = p.activityType === "realized";
      const eligible = accounts.filter((a) => !realized || a.status === "taxable");
      const ids = eligible.map((a) => a.id);
      const start = p.start ?? (realized || dividends ? today().slice(0, 4) + "-01-01" : undefined);
      const end = p.end ?? today();
      const range = (start ?? "First record") + " to " + end;
      const common: Prisma.InvestmentTransactionWhereInput = {
        removedAt: null,
        account: { item: { userId }, id: { in: ids }, isHidden: false },
        ...(p.term
          ? {
              security: {
                tickerSymbol: { equals: p.term, mode: "insensitive" },
              },
            }
          : {}),
      };
      const where: Prisma.InvestmentTransactionWhereInput = {
        ...common,
        currency: "USD",
        date: { gte: start ? new Date(start) : undefined, lte: new Date(end) },
        ...(dividends
          ? {
              OR: [
                { type: "dividend" },
                {
                  type: "cash",
                  subtype: { contains: "dividend", mode: "insensitive" },
                },
              ],
            }
          : realized
            ? { type: "sell" }
            : {}),
      };
      const trades = await this.db.investmentTransaction.findMany({
        where,
        orderBy: [{ date: "desc" }, { id: "desc" }],
        take: 10,
      });
      const evidence = trades.map((t) =>
        item(
          t.name,
          t.date.toISOString().slice(0, 10),
          t.amount === null ? "Unknown" : usd(t.amount.negated()),
          "/investments?tab=activity&id=" + t.id,
        ),
      );
      if (realized) {
        const history = await this.db.investmentTransaction.findMany({
          where: { ...common, date: { lte: new Date(end) } },
          orderBy: [{ date: "asc" }, { type: "asc" }, { id: "asc" }],
        });
        const r = estimateSales(new Set(ids), history, start!, end);
        return {
          answer: r.matched
            ? "Estimated taxable FIFO gain/loss from " +
              range +
              " is " +
              usd(r.estimated) +
              " across " +
              r.matched +
              (r.matched === 1 ? " matched sale." : " matched sales.")
            : "No matched taxable sales from " + range + ".",
          detail:
            r.unmatched +
            " unmatched. Estimates require complete history and exclude wash-sale adjustments. Links show sale proceeds. Verify with your broker.",
          evidence,
          followUps,
        };
      }
      if (dividends) {
        const totals = await this.db.investmentTransaction.aggregate({
          where,
          _sum: { amount: true },
          _count: { _all: true, amount: true },
        });
        const missing = totals._count._all - totals._count.amount;
        return {
          answer:
            totals._sum.amount !== null
              ? usd(totals._sum.amount.negated()) + " in known cash dividends from " + range + "."
              : missing
                ? "No dividend amounts available from " + range + "."
                : "No cash dividend records found from " + range + ".",
          detail:
            (missing ? missing + " dividend records have no amount. " : "") +
            "USD activity only. Excludes purchases coded as reinvestments. Showing up to ten records.",
          evidence,
          followUps,
        };
      }
      return {
        answer: trades.length
          ? "Here’s the latest matching investment activity."
          : "No matching investment activity found.",
        detail: range + " · Showing up to ten USD records.",
        evidence,
        followUps,
      };
    }
    const rows = holdings.filter(
      (h) =>
        accounts.some((a) => a.id === h.accountId) &&
        matches(h.security.tickerSymbol) &&
        h.currency === "USD" &&
        h.value !== null &&
        Number(h.value) >= 0 &&
        h.quantity !== null &&
        Number(h.quantity) >= 0,
    );
    const value = rows.reduce((s, h) => s.plus(h.value!), new D(0));
    const gain = rows.reduce((s, h) => s.plus(h.gainLoss ?? 0), new D(0));
    const known = rows.filter((h) => h.costBasis !== null);
    const basis = known.reduce((s, h) => s.plus(h.costBasis!), new D(0));
    const knownDetail = known.length
      ? "Known basis " + usd(basis) + " · unrealized gain/loss " + usd(gain) + "."
      : "Cost basis and unrealized gain/loss are unknown.";
    return {
      metric: rows.length
        ? {
            name: "positions",
            value: value.toString(),
            label: [p.term, p.account ?? "All accounts"].filter(Boolean).join(" · "),
            unit: "USD",
          }
        : undefined,
      answer: rows.length
        ? (p.term ? p.term + " · " : "") +
          usd(value) +
          " in " +
          rows.length +
          (rows.length === 1 ? " matching position. " : " matching positions. ") +
          knownDetail
        : "No matching priced USD holdings found.",
      detail:
        "Reported market values · USD long positions · " +
        rows.filter((h) => h.gainLoss === null).length +
        " missing cost basis.",
      evidence: rows
        .slice(0, 10)
        .map((h) =>
          item(
            h.security.tickerSymbol ?? h.security.name ?? "Security",
            accounts.find((a) => a.id === h.accountId)?.name +
              " · " +
              h.quantity +
              " units" +
              (h.gainLoss !== null ? " · " + usd(h.gainLoss) + " gain/loss" : ""),
            usd(h.value!),
            "/investments",
          ),
        ),
      followUps,
    };
  }
}
