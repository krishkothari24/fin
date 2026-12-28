import type { ChatPlan, ChatScope, OnDeviceClassifier } from "@fin/shared";
import type { ConfigService } from "@nestjs/config";
import { z } from "zod";
import type { QueryTurn } from "../src/advisor/frontier";
import { allowed, blocked, sensitive } from "../src/advisor/language";
import { interpret, Planner, planSchema, range } from "../src/advisor/planner";
import { today } from "../src/calendar";

// Native output is untrusted. Only these read-only reports can be suggested.
// All amounts, dates, identifiers and account filters stay under Fin's control.
const reports = {
  dining: { tool: "spending", category: "FOOD_AND_DRINK", focus: "dining", purchasesOnly: true },
  groceries: { tool: "spending", category: "FOOD_AND_DRINK", focus: "groceries", purchasesOnly: true },
  transportation: { tool: "spending", category: "TRANSPORTATION" },
  entertainment: { tool: "spending", category: "ENTERTAINMENT" },
  travel: { tool: "spending", category: "TRAVEL" },
  health: { tool: "spending", category: "MEDICAL" },
  housing: { tool: "spending", category: "RENT_AND_UTILITIES" },
  shopping: { tool: "spending", category: "GENERAL_MERCHANDISE" },
  spending: { tool: "spending" },
  merchant: { tool: "transactions" },
  income: { tool: "income" },
  cashFlow: { tool: "overview" },
  netWorth: { tool: "worth" },
  balances: { tool: "balances" },
  bills: { tool: "bills" },
  goals: { tool: "goals" },
  budget: { tool: "budgets" },
  holdings: { tool: "holdings" },
  investmentReturn: { tool: "performance" },
  investmentActivity: { tool: "activity" },
  allocation: { tool: "allocation" },
} as const satisfies Record<string, ChatPlan>;

const match = z
  .object({
    intent: z.enum(Object.keys(reports) as (keyof typeof reports)[]),
    merchant: z.string().max(80),
  })
  .strict();

type Intent = keyof typeof reports;
type Choices = "any" | (Intent | "category")[];
// Decide which refinements are safe before involving the model. Explicit
// filters, scenarios, comparisons, and follow-ups keep the built-in plan.
function choices(q: string, base: ChatPlan, scope: ChatScope, previous?: ChatPlan): Choices | undefined {
  if (
    previous &&
    /^(and |what about |how about |same |now |just |only |instead |the month before|last month|this month|yesterday)|\b(those|that one|them)\b/i.test(
      q,
    )
  )
    return;
  if (/["“$%]|\b(compare|versus|vs|average|what if|project|forecast|should i|recommend)\b/i.test(q)) return;
  if (
    Object.entries(base).some(
      ([key, value]) => value != null && !["tool", "term", "start", "end"].includes(key),
    )
  )
    return;
  const netWorth = /\b(owe|debt|debts|liabilities)\b/i.test(q) && /\b(own|assets)\b/i.test(q);
  switch (base.tool) {
    case "help":
      // Require financial or personal context so a general knowledge prompt
      // can't accidentally produce a plausible looking spending total.
      if (
        scope === "portfolio" ||
        /\b(i|we|our|me|my|us|money|cash|card|paid|payments?|charg\w*|autopilot|auto-?pay|withdrawals?|expenses?|how much|how expensive|cost|spent|spending|savings?|bank|investments?|portfolio|went (?:to|towards?)|take (?:anything|money) out)\b/i.test(
          q,
        )
      )
        return "any";
      return;
    case "transactions":
      if (netWorth) return ["netWorth"];
      if (!base.term) return ["merchant", "category", "bills"];
      if (/\bfor\b/i.test(q) && !/\b(at|from|paid to|find|search)\b/i.test(q)) return ["category"];
      return;
    case "holdings":
      if (!base.term && !/\b(holdings?|positions?|shares?|own|value|worth)\b/i.test(q))
        return ["investmentReturn", "investmentActivity", "allocation"];
      return;
    case "performance":
      if (/\btrades?\b/i.test(q) && !base.term) return ["investmentActivity"];
      return;
    case "spending":
      if (/\b(after|left|keep|kept|save|saved|more than|less than)\b/i.test(q)) return ["cashFlow"];
      if (/\b(plans?|caps?|allowance)\b/i.test(q)) return ["budget"];
      if (/\b(costs?|on|for|towards?)\b|\bspent \w+ing\b/i.test(q)) return ["category", "merchant"];
      return;
    case "balances":
      if (netWorth) return ["netWorth"];
      if (/\b(went|paid|spent|cost)\b/i.test(q)) return ["category", "merchant"];
      return;
    case "overview":
      if (/\b(targets?|goals?)\b/i.test(q)) return ["goals"];
  }
}

function resolve(question: string, scope: ChatScope, options: Choices, raw: unknown): ChatPlan | undefined {
  const result = match.safeParse(raw);
  if (!result.success) return;
  const { intent, merchant } = result.data;
  const report: ChatPlan = reports[intent];
  if (!allowed(report.tool, scope)) return;
  if (options !== "any" && !options.includes(intent) && !(report.category && options.includes("category")))
    return;
  if (intent === "merchant") {
    if (!/^[\p{L}\d][\p{L}\d ’'&.-]{1,79}$/u.test(merchant) || merchant !== merchant.trim()) return;
    // Keep descriptive phrases such as “new clothes” out of merchant searches.
    if (/\s/u.test(merchant) && !/\p{Lu}/u.test(merchant) && !/\b(at|from|paid to)\b/i.test(question)) return;
    const literal = merchant.replaceAll(".", "\\.");
    if (!new RegExp("(?<![\\p{L}\\d])" + literal + "(?![\\p{L}\\d])", "iu").test(question)) return;
  } else if (merchant) return;

  const day = today();
  const parsed = interpret(question, scope, undefined, day, {
    tool: report.tool,
    merchant,
    account: "",
    ticker: "",
    start: "",
    end: "",
    also: [],
  });
  if (parsed.clarify || (parsed.tool === "help" && scope !== "portfolio")) return;
  if (intent === "merchant" && parsed.term?.toLowerCase() !== merchant.toLowerCase()) return;

  const period = range(question.toLowerCase(), day);
  if (
    intent === "bills" &&
    ((period.end && period.end < day) ||
      !/\b(recurring|automatic\w*|auto[- ]?pay|autopilot|repeat\w*|subscriptions?|due|upcoming|scheduled|next|every|monthly|bills?)\b/i.test(
        question,
      ))
  )
    return;
  if (period.start && ["goals", "balances", "allocation", "holdings"].includes(report.tool)) return;
  const plan = parsed.tool === report.tool ? { ...parsed, ...report } : { ...report, ...period };
  if (report.category) delete plan.term;
  if ((report.focus || intent === "merchant") && !plan.start) Object.assign(plan, range("this month", day));
  if (intent === "merchant") plan.purchasesOnly = true;
  return planSchema.safeParse(plan).data;
}

export class PhonePlanner extends Planner {
  constructor(private readonly classify?: OnDeviceClassifier) {
    super({ get: () => undefined } as unknown as ConfigService);
  }

  override async route(question: string, scope: ChatScope, previous?: ChatPlan, cloud?: QueryTurn) {
    const baseline = await super.route(question, scope, previous, cloud);
    if (!this.classify || cloud || baseline.parts || blocked(question, scope) || sensitive(question))
      return baseline;
    if (/\b(?:which|what)\b.*\b(?:stock|share|fund|crypto)s?\b.*\bwill\b|\bpredict\b/i.test(question)) {
      return { ...baseline, plan: { tool: "help" as const } };
    }
    const options = choices(question, baseline.plan, scope, previous);
    if (!options) return baseline;
    let cancelDeadline = () => {};
    try {
      // Bound the wait even if a native bridge call never settles.
      const raw = await Promise.race([
        this.classify(question, scope),
        new Promise<undefined>((done) => {
          const timer = setTimeout(() => done(undefined), 5000);
          cancelDeadline = () => clearTimeout(timer);
        }),
      ]);
      const plan = resolve(question, scope, options, raw);
      return plan ? { ...baseline, plan, engine: "Apple Intelligence" } : baseline;
    } catch {
      // No logging, network retry or model-generated numbers on failure.
      return baseline;
    } finally {
      cancelDeadline();
    }
  }
}
