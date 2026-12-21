import type { ChatPlan, ChatScope, FinanceTool } from "@fin/shared";
import { monthOf, today } from "../calendar";
import { allowed, blocked, portfolioTools } from "./language";
import { interpret, planSchema, range } from "./planner";

export interface QueryStep {
  q: string;
  plan: ChatPlan;
}
const comparePattern =
  /\b(compare|comparison|versus|vs|against|side by side|separately|each|difference|better|both)\b/i;
const datePattern =
  /\b(?:(?:last|this|previous) (?:month|week|quarter|year)|(?:19|20)\d\d-(?:0[1-9]|1[0-2])|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|q[1-4])(?:\s+20\d\d)?)\b/gi;
const monthly = new Set<FinanceTool>([
  "transactions",
  "spending",
  "income",
  "overview",
  "budgets",
  "performance",
  "activity",
  "worth",
]);
export function recentPlan(q: string, scope: ChatScope, previous?: ChatPlan, history: ChatPlan[] = []) {
  const items = history.filter((p) => allowed(p.tool, scope) && p.tool !== "help");
  const last =
    previous && allowed(previous.tool, scope) && previous.tool !== "help" ? previous : items.at(-1);
  if (/(?:two questions ago|one before that|earlier question|previous topic|go back one)/i.test(q))
    return items.at(-2) ?? last;
  const linked = q.match(
    /(?:how about|what about|go back to|same as|again for|back to|like before|using (?:those|that)|what if|instead).*/i,
  );
  if (linked) {
    if (
      last &&
      ["forecast", "growth", "taxScenario", "stress"].includes(last.tool) &&
      /^(?:what if|how about|what about) .*(?:%|\$|years?|months?|shares?)/i.test(q) &&
      !/allocation|split|tax|forecast|growth/i.test(q)
    )
      return last;
    const wanted = /contribut|split|allocat|deposit/.test(q.toLowerCase())
      ? ["allocation", "optimize", "capacity"]
      : /forecast|growth|years?|% return/.test(q.toLowerCase())
        ? ["growth", "forecast"]
        : /merchant|charge|purchase/.test(q.toLowerCase())
          ? ["transactions"]
          : [];
    if (wanted.length) {
      const found = items
        .slice()
        .reverse()
        .find((p) => wanted.includes(p.tool));
      if (found) return found;
    }
  }
  return last;
}

export function comparableMerchants(q: string, names: string[]): string[] {
  const norm = (v: string) =>
    " " +
    v
      .toLowerCase()
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim() +
    " ";
  const text = norm(q);
  const candidates = names
    .flatMap((name) => {
      const exact = norm(name);
      const alias = exact.replace(/\s(?:market|coffee|air lines|inc|llc|pharmacy|com) $/, " ");
      const token = text.includes(exact) ? exact : alias;
      if (
        token.trim().length < 3 ||
        !text.includes(token) ||
        /\b(?:credit|payment|transfer|account|bank|income|rent|food|budget|card)\b/.test(token)
      )
        return [];
      return [{ name, token, index: text.indexOf(token) }];
    })
    .sort((a, b) => a.index - b.index || b.token.length - a.token.length);
  const unique = candidates.filter((x, i) => !candidates.slice(0, i).some((y) => y.token.includes(x.token)));
  return unique.map((x) => x.name).slice(0, 5);
}

export function needsMerchants(q: string, scope: ChatScope, plan: ChatPlan) {
  return (
    scope === "finance" &&
    ["spending", "transactions", "overview", "budgets", "help"].includes(plan.tool) &&
    (comparePattern.test(q) || /\b(?:and|or)\b/.test(q)) &&
    !blocked(q, scope)
  );
}

export function workflows(
  question: string,
  scope: ChatScope,
  main: ChatPlan,
  also: FinanceTool[],
  previous?: ChatPlan,
  merchants: string[] = [],
  day = today(),
  parts: QueryStep[] = [],
): QueryStep[] {
  const q = question.toLowerCase();
  if (blocked(q, scope) || !allowed(main.tool, scope)) return [{ q: question, plan: { tool: "help" } }];
  if (main.explain) return [{ q: question, plan: main }];
  const steps: QueryStep[] = [];
  const add = (plan: ChatPlan, part = question) => {
    if (!allowed(plan.tool, scope) || steps.length >= 6) return;
    const parsed = planSchema.safeParse(plan);
    if (!parsed.success) return;
    if (!steps.some((s) => JSON.stringify(s.plan) === JSON.stringify(parsed.data)))
      steps.push({ q: part, plan: parsed.data });
  };
  const dates = range(q.replace(/\$[\d,.]+/g, "").replace(/["“][^"”]+["”]/g, ""), day);
  const compare = comparePattern.test(q) || /\b(?:what|how).*chang\w*.*(?:from|between)\b/.test(q);
  const quote = [...question.matchAll(/["“]([^"”]{1,100})["”]/g)].map((m) => m[1]);
  const sources = quote.length > 1 ? quote : merchants;
  const combine = /\b(and|then|also|plus|with|both|alongside|versus|vs|compare)\b|[,;?].+\w/i.test(q);
  if (
    compare &&
    ["growth", "stress", "optimize", "allocation", "forecast", "taxScenario"].includes(main.tool)
  ) {
    // Branch a common scenario by the specific parameter being compared.
    // Reparse each part so a second amount can't become an extra deposit.
    const pair =
      question.match(
        /(-?\d+(?:\.\d+)?\s*%)\s+(?:or|and|v(?:s|ersus)\.?|against|to|with)\s+(-?\d+(?:\.\d+)?\s*%)/i,
      ) ??
      question.match(
        /(\$\s*[\d,]+(?:\.\d+)?)\s+(?:or|and|v(?:s|ersus)\.?|against|to|with)\s+(\$\s*[\d,]+(?:\.\d+)?)/i,
      ) ??
      question.match(
        /(\d+\s+(?:months?|years?|shares?))\s+(?:or|and|v(?:s|ersus)\.?|against|to|with)\s+(\d+\s+(?:months?|years?|shares?))/i,
      );
    if (pair) {
      for (const arm of pair.slice(1)) {
        const part = question.replace(pair[0], () => arm);
        const p = interpret(part, scope, previous, day);
        if (p.tool === main.tool && !p.clarify) add(p, part);
      }
      if (steps.length === 2) return steps;
      steps.length = 0;
    }
  }
  if (main.clarify) return [{ q: question, plan: main }];
  if (main.tool === "capacity") {
    const shock =
      q.match(/(\d+(?:\.\d+)?)\s*%\s*(?:market )?(?:drop|decline|crash)/)?.[1] ??
      q.match(/(?:drops?|declines?|falls?|fell|down|crashes?) (?:by )?(\d+(?:\.\d+)?)\s*%/)?.[1];
    const rate = shock && Number(shock) <= 100 ? Number(shock) : undefined;
    add(main);
    // Dependent modeling uses the calculated capacity, not an amount guessed by the LLM.
    if (
      /allocat|split|distribut|spread|invest (?:it|that)|portfolio|stocks?|roth|tax.loss|risk|brokerage/.test(
        q,
      )
    )
      add({ tool: "optimize", avoidLosses: main.avoidLosses, rate });
    if (/loss|harvest|tax/.test(q)) add({ tool: "losses" });
    if (shock || /market (?:drop|fell)|stress|risk/.test(q)) add({ tool: "stress", rate });
    return steps;
  }
  if (scope === "finance" && sources.length > 1 && (compare || combine)) {
    for (const term of sources.slice(0, 4))
      add(
        {
          tool: "spending",
          purchasesOnly: true,
          term,
          start: dates.start ?? monthOf(day) + "-01",
          end: dates.end ?? day,
          account: main.account,
        },
        question,
      );
    return steps;
  }
  if (
    scope === "finance" &&
    /\b(?:groceries|grocery)\b/.test(q) &&
    /\b(?:restaurants?|dining|eating out|takeout)\b/.test(q) &&
    !q.includes("budget")
  ) {
    for (const focus of ["groceries", "dining"] as const)
      add({
        tool: "spending",
        category: "FOOD_AND_DRINK",
        purchasesOnly: true,
        focus,
        account: main.account,
        start: dates.start ?? monthOf(day) + "-01",
        end: dates.end ?? day,
      });
    return steps;
  }
  const accountSplit = /\broth\b/.test(q) && /\b(brokerage|taxable|individual)\b/.test(q);
  const bankSplit = scope === "finance" && /\bchecking\b/.test(q) && /\bsavings\b/.test(q);
  if (
    (accountSplit || bankSplit) &&
    [
      "performance",
      "holdings",
      "allocation",
      "activity",
      "balances",
      "transactions",
      "growth",
      "stress",
    ].includes(main.tool) &&
    !main.amount
  ) {
    for (const account of accountSplit ? ["roth", "brokerage"] : ["checking", "savings"])
      add({ ...main, account }, question.replace(/checking|savings/gi, ""));
    return steps;
  }
  if (
    portfolioTools.includes(main.tool) &&
    main.tool !== "help" &&
    (compare || /\band\b/.test(q)) &&
    !main.exclude?.length
  ) {
    const symbols = [
      ...new Set(
        question
          .match(/\b[A-Z][A-Z0-9.-]{1,9}\b/g)
          ?.filter((x) => !["IRA", "USD", "ETF", "YTD", "MTD", "ROTH", "FIFO", "AND", "VS"].includes(x)),
      ),
    ];
    if (
      symbols.length > 1 &&
      ["holdings", "activity", "allocation", "losses", "stress"].includes(main.tool) &&
      !main.amount
    ) {
      for (const term of symbols.slice(0, 4)) add({ ...main, term }, term);
      return steps;
    }
  }
  if (compare && monthly.has(main.tool)) {
    if (
      /\b(?:last|previous) month\b/.test(q) &&
      /\b(?:(?:the )?(?:one|month) before|(?:the )?(?:previous|prior) month)\b/.test(
        q.replace(/\b(?:last|previous) month\b/, ""),
      )
    ) {
      for (const n of [1, 2]) add({ ...main, ...range("last month", monthOf(day, 1 - n) + "-01") });
      return steps;
    }
    const periods = [...new Set(q.match(datePattern) ?? [])];
    if (periods.length >= 2) {
      for (const period of periods.slice(0, 4)) {
        const r = range(period, day);
        if (r.start && r.end) add({ ...main, ...r });
      }
      if (steps.length > 1) return steps;
      steps.length = 0;
    }
  }
  const clauses = question
    .split(
      /\s*(?:[;?]\s*|,\s*(?:and |also )?|\b(?:and|also|then|plus)\s+)(?=(?:how|what|why|which|when|can|could|do |did |show |am |is |are |check |compare |review |model |project |simulate |tell |list |find |give |where |calculate |forecast |my (?:income|budget|net worth|bills|goals|expenses|spending|allocation|holdings|gains|tax|return))\b)/i,
    )
    .filter(Boolean);
  if (clauses.length > 1) {
    const plans = clauses.slice(0, 5).map((part) => ({ part, p: interpret(part, scope, previous, day) }));
    for (const { part, p } of plans) {
      if (
        monthly.has(p.tool) &&
        !range(part.toLowerCase(), day).start &&
        dates.start &&
        !/recent|latest|today/i.test(part)
      )
        Object.assign(p, dates);
      if (p.tool === "taxScenario" && !p.term && !p.shares && !p.amount && !p.salePercent && !p.saleAll)
        continue;
      if (p.tool !== "help") add(p, part);
    }
    if (steps.length >= 2) return steps;
    steps.length = 0;
  }
  if (scope === "finance" && merchants.length === 1 && combine && /\bbudget/.test(q)) {
    add({
      tool: "transactions",
      purchasesOnly: true,
      term: merchants[0],
      start: dates.start ?? monthOf(day) + "-01",
      end: dates.end ?? day,
    });
    add({ tool: "budgets", category: main.category, ...dates });
    return steps;
  }
  if (parts.length >= 2 && main.tool !== "help" && combine) {
    for (const { q: literal, plan: step } of parts) {
      if (step.tool === "help" || blocked(literal, scope) || !question.includes(literal)) continue;
      const p = { ...step };
      if (monthly.has(p.tool) && !p.start && dates.start) Object.assign(p, dates);
      add(p, literal);
    }
    if (steps.length >= 2 && steps.some((s) => s.plan.tool === main.tool)) return steps;
    steps.length = 0;
  }
  add(main);
  // Additional tools must be supported by a distinct request in the text.
  if (combine && main.tool !== "help") {
    const topics: [FinanceTool, RegExp][] = [
      ["worth", /\bnet worth\b/],
      ["goals", /\b(?:savings )?goals?\b/],
      ["bills", /\bbills? due|upcoming (?:bills|payments)/],
      ["budgets", /\bbudget(?:s|ing)?\b/],
      ["alerts", /\balerts?\b/],
      ["activity", /\b(?:dividends?|realized gains?|trade history)\b/],
      ["performance", /\b(?:portfolio|account|investment|brokerage) (?:returns?|performance)\b/],
      ["losses", /\b(?:harvest\w*|tax.loss review|unrealized losses)\b/],
      ["recentSales", /recent sales|wash.sale windows?/],
      ["allocation", /\b(?:my allocation|target mix|how concentrated)\b/],
      ["holdings", /\b(?:my holdings|my positions)\b/],
      ["income", /\b(?:income|paychecks?)\b/],
      ["spending", /\b(?:spending|expenses)\b/],
    ];
    const hits = topics.filter(([_, match]) => match.test(q));
    for (const [tool] of hits) {
      if (
        tool === main.tool ||
        (main.tool === "overview" && ["income", "spending"].includes(tool)) ||
        (main.avoidLosses && tool === "losses")
      )
        continue;
      if (!also.includes(tool) && hits.length < 2) continue;
      const plan: ChatPlan = { tool };
      if (monthly.has(tool)) Object.assign(plan, dates);
      if (tool === "activity" && q.includes("dividend")) plan.activityType = "dividends";
      if (tool === "activity" && q.includes("realized")) plan.activityType = "realized";
      add(plan);
    }
  }
  return steps;
}
