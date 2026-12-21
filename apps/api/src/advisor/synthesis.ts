import type { AdvisorPreferences, ChatAnswer, ChatPlan, ChatStep, FinanceTool } from "@fin/shared";
import { z } from "zod";
import type { FrontierTurn } from "./frontier";
import { findings, method, type Finding } from "./reasoning";
import { cash, D } from "./calculations";
import { structured, ModelOptions } from "./protocol";

export function describe(p: ChatPlan) {
  const pricing = { gt: "over", gte: "at least", lt: "under", lte: "at most", between: "between" };
  return [
    p.term,
    p.account,
    p.focus ?? p.category?.replaceAll("_", " ").toLowerCase(),
    p.start === p.end ? p.start : [p.start, p.end].filter(Boolean).join(" to "),
    p.time && p.time + " ±30 min",
    p.amount &&
      (p.comparison ? pricing[p.comparison] + " " : p.tool === "transactions" ? "exactly " : "") +
        cash(p.amount) +
        (p.upper ? " and " + cash(p.upper) : ""),
    p.shares && p.shares + " shares",
    p.saleAll && "all shares",
    p.salePercent && p.salePercent + "% of position",
    p.payment && cash(p.payment) + "/month",
    p.reserve !== undefined ? p.reserve + " months reserved" : undefined,
    p.months && p.months + " months",
    p.rate !== undefined ? p.rate + "%" : undefined,
    p.avoidLosses ? "skip loss tickers" : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function comparison(steps: ChatStep[]) {
  if (steps.length !== 2) return;
  const [a, b] = steps.map((s) => s.metric);
  if (!a || !b || a.name !== b.name || a.unit !== b.unit || a.label === b.label) return;
  const difference = new D(a.value).minus(b.value);
  const format = (v: string) => (a.unit === "percent" ? v + "%" : cash(v));
  const distance =
    a.unit === "percent" ? difference.abs().toFixed(2) + " percentage points" : cash(difference.abs());
  return (
    a.label +
    " (" +
    format(a.value) +
    ") " +
    (difference.isZero() ? "matches " : "is " + distance + (difference.gt(0) ? " above " : " below ")) +
    b.label +
    " (" +
    format(b.value) +
    ")."
  );
}
const topics: Partial<Record<FinanceTool, string>> = {
  spending: "Spending",
  income: "Income",
  overview: "Net cash flow",
  allocation: "Portfolio weight",
  performance: "Estimated return",
  holdings: "Market value",
  transactions: "Net purchases",
  taxScenario: "Estimated FIFO gain or loss",
  forecast: "Projected cash",
  growth: "Projected ending value",
  optimize: "Constrained target error",
  stress: "Modeled decline",
};
export function factInputs(facts: Finding[]) {
  return facts.map(({ topic, reason, stats, step }, i) => ({ id: i + 1, step, topic, reason, stats }));
}
const outline = z
  .object({
    focus: z.array(z.int().min(1).max(24)).min(1).max(3),
    question: z.string().max(130),
  })
  .strict();

const priority: Record<AdvisorPreferences["priority"], RegExp> = {
  balanced: /negative|limiting|shortfall|potential replacement|unusual/,
  debt: /card|bill|liabilities|shortfall|negative/,
  reserves: /cash|limiting|shortfall|negative|card/,
  investing: /stock|deposit|growth|principal|lot|loss|replacement|downside/,
};
function safeQuestion(s: string) {
  return (
    /^(?:how|which|what|could|would|do|does|are|is|can|where|when)\b[a-z ,'-]{7,120}\?$/i.test(s) &&
    /\b(?:cash|income|spending|bills?|budgets?|debt|expenses?|charges?|savings|balances?|reserve|cards?|deposit\w*|contribution\w*|risk|stocks?|investments?|portfolio|allocation|returns?|rate|growth|projection|scenario|cost basis|prices?|losses?|gains?|lots?|purchases?|dividends?|holdings?|payments?|goals?|targets?|assumptions?|fees|withdrawals?)\b/i.test(
      s,
    ) &&
    !/\b(?:must|should|always|never|guarantee\w*|buy|sell|execute|trade|transfer|send|password|key|tax.free|owe|deductible|sure|certain|definitely|best|safe|guaranteed|recommend\w*|will|can you|would you|do you|your|email|ignore|http|instructions|secret|double|zero|one|two|three|four|five|ten|hundred|thousand|percent|million)\b/i.test(
      s,
    )
  );
}

export async function synthesize(
  steps: ChatStep[],
  prefs: AdvisorPreferences,
  model?: ModelOptions,
  cloud?: FrontierTurn,
): Promise<ChatAnswer["synthesis"]> {
  if (steps[0]?.plan.explain) {
    const text = method(steps[0]);
    return text ? { text, sources: [1], generated: false } : undefined;
  }
  const raw = comparison(steps);
  const subject = topics[steps[0]?.plan.tool];
  const compared = raw && (subject ? subject + ". " + raw : raw);
  const facts = findings(steps);
  if (!facts.length) return compared ? { text: compared, sources: [1, 2], generated: false } : undefined;
  // A numeric comparison already covers both sides. A cross-topic summary
  // can include more than one independent observation. Never accept freeform
  // model assertions or model-provided dollar amounts.
  const count = steps.length > 1 ? Math.min(3, steps.length) : 1;
  function pack(chosen: Finding[], generated: boolean, question = "") {
    const relevant = chosen.filter((f, i, a) => a.findIndex((g) => g.step === f.step) === i).slice(0, count);
    const distinct = steps.length > 1 && steps.every((s) => s.plan.tool === steps[0].plan.tool);
    const lines = compared ? [compared] : relevant.slice(0, distinct ? 1 : count).map((f) => f.text);
    const sources = compared ? [1, 2] : relevant.slice(0, distinct ? 1 : count).map((f) => f.step);
    return { text: [...lines, question].filter(Boolean).join(" "), sources, generated };
  }
  const preferred = priority[prefs.priority];
  const ordered = [...facts].sort(
    (a, b) => Number(preferred.test(b.reason)) - Number(preferred.test(a.reason)),
  );
  const fallback = pack(ordered, false);
  const remote = cloud?.shareMetrics && cloud.model && !cloud.receipt.error && cloud.receipt.calls === 1;
  if ((!model && !remote) || !prefs.explanations) return fallback;
  try {
    const input = {
      system:
        "You are a financial evidence editor. Rank the supplied verified facts according to the user's priority. Return focus with up to three fact IDs, most useful first. Choose distinct steps. Prefer a concrete explanation or risk to a generic check. Always include a binding cash constraint if given. Write question as a brief optional follow-up the user might ask in first person about one of those facts. Refer only to a provided topic. Use plain English, no figures, names, assumptions, claims, commands, personal advice or unsupported capabilities. If unsure, use an empty question.",
      message: JSON.stringify({ priority: prefs.priority, comparison: !!compared, facts: factInputs(facts) }),
    };
    const result = remote
      ? await cloud.infer(outline, input, "findings")
      : await structured(model!, outline, input, 180, 14000);
    if (!result || result.focus.some((i) => i > facts.length)) return fallback;
    const ranked = result.focus.map((i) => facts[i - 1]);
    const important = facts.filter((f) => /limiting|negative headroom|cash shortfall/.test(f.reason));
    return pack(
      [...important, ...ranked, ...ordered],
      true,
      safeQuestion(result.question) ? result.question : "",
    );
  } catch {
    return fallback;
  }
}
