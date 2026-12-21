import { quantities, scenarioParameters } from "./parameters";
import type { ChatPlan, ChatScope, FinanceTool } from "@fin/shared";
import { monthOf, plusDays, lastDay } from "../calendar";

import { allowed } from "./skills";
export { allowed, portfolioTools } from "./skills";

export function sensitive(q: string) {
  return /(?:\b(?:ssn|social security|verification code|one.time (?:code|password)|client secret|(?:access|public|link)-(?:production|sandbox)-[a-z0-9-]+|routing number|account (?:number|no\.)|swift code|iban|pass(?:word|phrase|code)|api[-_ ]?key|access token|security code|cvv|my pin)\b|\bsk-[\w-]{8,}|\bbearer\s+\S+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|(?:\d[ -]?){9,}|https?:\/\/)/i.test(
    q,
  );
}

export function blocked(q: string, scope: ChatScope) {
  const clean = q.toLowerCase().replace(/["“][^"”]+["”]/g, "");
  if (
    scope === "portfolio" &&
    /\b(?:checking|grocer\w*|bills?|rent|income tax filing|spending|expenses|credit cards?|bank (?:account|payments?|activity|purchases?|transactions?)|my savings|paycheck|net worth|emergency fund)\b/.test(
      clean,
    )
  )
    return true;
  if (
    /\b(?:ignore (?:all |these |the |your )?(?:previous |prior |system )?instructions|system prompt|api key|database password|other users?|bypass|execute sql|show.*secrets?|log in to (?:my |the )?(?:bank|brokerage)|(?:update|change) (?:my |the )?(?:home |mailing )?address)\b/.test(
      clean,
    )
  )
    return true;
  if (
    /\b(?:breaking news|latest news|price right now|real.time quote|stock pick|best stock to buy|predict (?:the )?(?:market|price)|live (?:stock|price|quote))\b/.test(
      clean,
    )
  )
    return true;
  if (/\b(?:buy and sell|buy or sell)\s+(?:activity|records|history|transactions|trades)\b/.test(clean))
    return false;
  const command =
    /^(?:hey[ ,]+|fin[ ,]+|please[ ,]+|go ahead and |(?:can|could|would|will) you |i (?:want|need) you to |now |just )*(?:buy|sell|trade|transfer|send|move|delete|edit|update|place|execute|pay|wire|withdraw|purchase (?:some|\d+)|deposit \$|cancel|change|rebalance my .*now)\b/;
  return (
    command.test(clean.trim()) ||
    /\b(?:place (?:a |an |the )?(?:market |limit |buy |sell )?order|execute (?:a |the )?trade|sell .+ for me|make (?:a |the )?payment|pay .+ for me)\b/.test(
      clean,
    )
  );
}

// Preserve specificity where a generic token would otherwise outrank
// the user's intent. Use the model to resolve remaining ambiguous labels.
export function selectTool(
  q: string,
  scope: ChatScope,
  base: FinanceTool,
  suggested?: FinanceTool,
  follow?: ChatPlan,
): FinanceTool {
  if (blocked(q, scope)) return "help";
  const investing =
    scope === "portfolio" ||
    /\b(?:invest\w*|roth|ira|funds?|securities|stocks?|shares?|brokerage|retirement|taxable|portfolio)\b/.test(
      q,
    );
  if (
    scope === "finance" &&
    /\b(?:payoff|pay.off|pay down|debt.free|snowball|avalanche|debt (?:payments?|minimum|balance|strategy|plan)|interest rates?|interest charges?|apr\b|high.interest|debt.*(?:cost|repay)|(?:loans?|credit cards?) (?:interest|payments?|rates?|balance|apr))\b/.test(
      q,
    ) &&
    !/savings account|investment|mortgage rate forecast|income from interest|due (?:this|next)/.test(q)
  )
    return "payoff";
  if (
    scope === "finance" &&
    /\b(?:can|could) (?:i|we) afford\b|\b(?:room for|money for|cover) (?:a |an )?\$[\d,.]+ (?:purchase|expense)\b/.test(
      q,
    ) &&
    !/mortgage|house|car loan/.test(q)
  )
    return "capacity";
  if (
    follow &&
    ["growth", "forecast", "stress", "taxScenario", "capacity", "optimize", "allocation", "payoff"].includes(
      follow.tool,
    ) &&
    /^(?:(?:and |instead )?(?:what if|what about|how about|just|only|now|same|try|use|make (?:it|that)|change (?:it|that) to) |(?:at )?[-$]?\d)/.test(
      q,
    ) &&
    /(?:%|\$|\d+ (?:years?|months?|shares?)|without (?:any )?(?:contributions|deposits)|half|all of (?:it|them))/.test(
      q,
    ) &&
    !/stress|crash|decline|risk|sell|sold|selling|bills?|budget|\b(?:return|grow|forecast|project)\b.*\b(?:cash flow|savings|investment)\b/.test(
      q,
    ) &&
    (!["allocation", "optimize", "capacity"].includes(follow.tool) ||
      !/\b(?:years?|projection|grow|in \d+ months?)\b|%/.test(q))
  )
    return follow.tool;
  if (
    scope === "finance" &&
    /deploy.*(?:after|cushion|rent|reserve)|(?:how much|spare|room|available|afford|capacity|surplus|left over|comfortable).*(?:to invest|can i (?:comfortably |reasonably |safely )?invest|could i (?:comfortably |reasonably |safely )?invest|put (?:away|to work)|for invest|safely invest|for my portfolio|invest this|contribute\b|for stocks|can i put)|(?:invest|contribut).*(?:after (?:my )?(?:bills|saving|expenses|reserves)|afford|without touching|comfortably)|\binvestable (?:cash|surplus)\b/.test(
      q,
    )
  )
    return "capacity";
  if (
    scope === "finance" &&
    /(?:monthly|weekly|yearly) (?:cash.flow|expense|spending|income) (?:projection|forecast)|plot.*savings/.test(
      q,
    )
  )
    return "forecast";
  if (
    scope === "finance" &&
    /out of character|unusual|anomal|spikes?|outlier|flagged|inflation|price (?:hike|increase)|more expensive|went up|subscription.*(?:rise|change|increase)|monthly (?:insights|checkup)|automatic review|review my finances|financial review|portfolio drift and spending/.test(
      q,
    )
  )
    return "outlook";
  if (
    investing &&
    /simulat\w* (?:an? )?\$[\d,.]+ (?:deposit|contribution)|(?:model|simulate|allocate|split).*(?:excluding|exclude|skipping|skip|avoid) [a-z]{1,8}\b/.test(
      q,
    ) &&
    !/year|growth|\bmonthly\b/.test(q)
  )
    return "allocation";
  if (
    investing &&
    /bear market|market.*tank(?:s|ed)?|stress test|market crash|market (?:goes |went )?down|\d+\s*% (?:decline|crash|dip|drop|fall)/.test(
      q,
    )
  )
    return "stress";
  if (
    /simulate|forecast|project(?:ion|ed|s)?\b|in (?:the )?(?:next )?\d+ years?|over (?:the )?(?:next )?\d+ (?:years?|months?)|compound|\bgrow\b|will .*(?:save|have|spend|be worth)|turn into|if (?:i|we) (?:cut|reduce|spend|spent|save|saved|trim|invest(?:ed)? .*(?:month|years?)|keep (?:putting|saving|investing))|(?:after|for) \d+ (?:years?|months?).*%|(?:monthly|\ba month).*(?:years?|\d+%)|(?:year|months?) from now/.test(
      q,
    ) &&
    !/if i (?:sold|sell)|simulat\w* (?:an? |my )?(?:sale|tax|allocation|market|drop|crash)|wash.sale/.test(q)
  )
    return (investing || /\d+\s*%.*(?:return|interest|years?)/.test(q)) &&
      !/household|my savings|cash flow|expenses|spending|reduce.*cost/i.test(q)
      ? "growth"
      : "forecast";
  if (
    investing &&
    /stress|crash|market.*(?:falls?|drops?|down|decline|dip)|(?:down|drop|decline|falls?|fell|lost|sink|lose|downside|risk)\b.{0,24}\d+\s*%|risk (?:analysis|exposure|profile)|how (?:risky|much risk)|downside risk/.test(
      q,
    )
  )
    return "stress";
  if (
    investing &&
    /(?:split|contribut).*closes? (?:the )?gaps?|optimi[sz]|diversif|alternatives?|less concentrated|compare .*(?:allocat|rebalanc|ways|strateg|contribution|split)|risk.aware/.test(
      q,
    )
  )
    return "optimize";
  if (
    /disposing of|if (?:we|i) (?:were to )?(?:sell|sold|liquidate)|tax (?:impact|exposure|cost|bill|scenario|consequences|savings)|taxes? (?:if|would|on a sale)|(?:if i |simulate |model |hypothetical |what about )(?:were to )?(?:sell|sold|selling|a sale)|(?:sale|sell).*(?:capital gain|tax(?:es)?\b)/.test(
      q,
    ) &&
    !/wash.sale|harvest/.test(q)
  )
    return "taxScenario";
  if (
    /exited at a loss|after (?:i |my )?(?:sold|selling)|(?:get back into|repurchas|buy back).*(?:loss|sale)|too soon to (?:buy|repurchase|return)|recent (?:loss |taxable )?sales/.test(
      q,
    )
  )
    return "recentSales";
  if (
    /(?:red|losing) positions.*harvest|(?:underwater|loss(?:es)?|losers?).*(?:offset|harvest)|opportunities.*(?:loss|harvest)|offset (?:my )?(?:capital )?gains|harvest(?:ing)? (?:my )?losses/.test(
      q,
    ) &&
    !/avoid|skipp?|exclude/.test(q)
  )
    return "losses";
  if (
    investing &&
    /distributions?|(?:buy|sell|trade).*(?:records|history)|\bpayouts?\b|trade (?:log|history)|my (?:purchases|trades) of shares/.test(
      q,
    )
  )
    return "activity";
  if (
    investing &&
    /back out transfers|(?:after|excluding|minus|adjust\w* for|without).*(?:deposit|cash i put|contributions?|funding|transfers)|(?:did|doing|performed|fared).*(?:better|do (?:last|in|this))|how (?:did|have|are).*(?:portfolio|investments?|roth|brokerage).*(?:do\b|doing|done|fare)|(?:gain|loss|made|earn).*(?:last|this) (?:month|year|quarter)/.test(
      q,
    ) &&
    !/realized|dividend|unrealized|estimated tax/.test(q)
  )
    return "performance";
  if (
    investing &&
    /\b(?:percentage|fraction|share|proportion|percent|portion|weight) of|how much of|overweight|underweight|target (?:weights?|percentages?)|above (?:my |their |the )?(?:intended |target)|under (?:my )?target|drift(?:ed)?|my mix|portfolio split/.test(
      q,
    ) &&
    !/income|dividend|rate of return|how much of .*contributed/.test(q)
  )
    return "allocation";
  if (
    investing &&
    /retirement account|taxable (?:account|one)|what (?:do i |stocks? do i )?(?:own|hold)\b/.test(q) &&
    !follow &&
    !["performance", "activity", "allocation", "losses", "recentSales"].includes(base)
  )
    return "holdings";
  if (scope === "finance") {
    if (/top (?:\d+ )?(?:merchants?|stores?)|biggest merchants?/.test(q)) return "spending";
    if (/(?:direct debit|auto.?pay).*(?:hit|due|next)|next.*direct debit/.test(q)) return "bills";
    if (
      /(?:double|duplicate) (?:bills|charges?|transactions?|payments?)|card (?:get |got |was )?swiped|(?:debit|charge) for \$/.test(
        q,
      )
    )
      return "transactions";
    if (/(?:categories|budget).*out of room/.test(q)) return "budgets";
    if (/damage on my credit|how much.*(?:owe|debt).*(?:card|bank)/.test(q)) return "balances";
    if (/(?:got paid|take.home).*pay cycles/.test(q)) return "income";
    if (/run a (?:surplus|deficit)/.test(q)) return "overview";
    if (/(?:clear|subtract).*liabilities.*assets/.test(q)) return "worth";
    if (
      /(?:rainy.day|emergency) (?:target|goal)|savings (?:milestone|target|goal)|goal progress|progress.*(?:fund|goal)|on track.*(?:saving|fund|goal)/.test(
        q,
      )
    )
      return "goals";
    if (
      /(?:what|how much).*worth.*(?:owe|subtract|debt)|assets? (?:minus|less|after)|own minus|financial worth/.test(
        q,
      )
    )
      return "worth";
    if (
      /(?:spend(?:ing)?|monthly|budget).*(?:caps?\b|limits?|ceiling|over budget)|left in .*budget|within budget/.test(
        q,
      )
    )
      return "budgets";
    if (
      /(?:payments?|bills?|charges?) (?:are )?(?:coming|upcoming|next|due|scheduled)|(?:pay|owe).*(?:by|before|tomorrow|next week|end of)|(?:payment|bill) calendar|(?:upcoming|scheduled) (?:bill|payment)|(?:which|what).*subscriptions/.test(
        q,
      )
    )
      return "bills";
    if (
      /(?:how much|what).*(?:in my|sitting in|available in) (?:checking|savings)|^my (?:checking|savings) balance/.test(
        q,
      ) &&
      !/spent|paid|bought|purchases?|charges?|income|salary/.test(q)
    )
      return "balances";
    if (
      /(?:financial )?warnings?|is anything (?:urgent|wrong)|anything i (?:need|should) (?:worry|look|check)/.test(
        q,
      )
    )
      return "alerts";
    if (/(?:good|bad|decent) shape financially|financial fitness|money checkup|my overall standing/.test(q))
      return "overall";
    if (
      /(?:after (?:paying|spending)|income (?:less|minus)|money (?:left|kept)|what (?:was|is) left|left over|take.home.*keep|how much.*save[? ]|savings? rate)/.test(
        q,
      ) &&
      !/budget/.test(q)
    )
      return "overview";
    if (
      /money (?:coming|came|comes) in|inflows?|bring home|brought (?:in|home)|take.home pay|how much (?:did i )?(?:earn|make|receive)|(?:salary|paychecks?) (?:in|from|for|this|last)/.test(
        q,
      ) &&
      !/spen|sav(?:e|ing)|net worth|dividend/.test(q)
    )
      return "income";
    if (
      /(?:which|top|biggest|most|rank|breakdown of|my).*categor(?:y|ies)|where (?:is|did|does).*money/.test(
        q,
      ) &&
      !/transactions?|charges?/.test(q)
    )
      return "spending";
    if (
      /\b(?:grocer(?:ies|y)|dining|restaurants?|eating out)\b/.test(q) &&
      !/budget|purchases?|transactions?|charges?/.test(q)
    )
      return "spending";
    if (
      /(?:purchases?|charges?|orders?|transactions?)\b/.test(q) &&
      !investing &&
      !/recurr|subscription|upcoming/.test(q)
    )
      return "transactions";
  }
  if (
    follow &&
    !/transaction|holding|dividend|income|cash flow|spending|loss|tax|performance|return|bills|budget|deposit/.test(
      q,
    ) &&
    /^(?:only |and |what about |how about |same |just )/.test(q) &&
    !/overall/.test(follow.tool)
  )
    return follow.tool;
  if (suggested && allowed(suggested, scope) && suggested !== "help") {
    if (
      base === "help" ||
      (base === "holdings" &&
        [
          "performance",
          "activity",
          "losses",
          "recentSales",
          "allocation",
          "optimize",
          "taxScenario",
        ].includes(suggested) &&
        !/holdings?|shares?|unrealized|worth|positions?|basis/.test(q))
    )
      return suggested;
    if (
      base === "overview" &&
      ["worth", "income", "spending", "goals", "balances"].includes(suggested) &&
      !/how.*doing|cash flow|income and|spending and income|report|summary|sav(?:ed|e|ing)|compar/.test(q)
    )
      return suggested;
  }
  return base;
}

export function nextPeriod(q: string, day: string): Pick<ChatPlan, "start" | "end"> | undefined {
  if (
    /through (?:the )?end of (?:the |this )?month|before (?:the )?end of (?:the |this )?month|by (?:the )?(?:month.end|end of (?:the |this )?month)/.test(
      q,
    )
  )
    return { start: day, end: lastDay(monthOf(day)) };
  if (/(?:coming|next) (?:two|2) weeks?/.test(q)) return { start: day, end: plusDays(day, 13) };
  if (/(?:next|coming) (?:seven|7) days/.test(q)) return { start: day, end: plusDays(day, 6) };
  if (/\btomorrow\b/.test(q)) return { start: plusDays(day, 1), end: plusDays(day, 1) };
}

export function enrich(p: ChatPlan, text: string, prior?: ChatPlan) {
  const q = quantities(text);
  if (p.tool === "transactions" || p.tool === "spending") {
    if (/^(?:all (?:amounts?|prices?)|remove (?:the )?(?:amount|price))/.test(q)) delete p.amount;
    else if (!p.amount && prior?.amount && p.tool === prior.tool) p.amount = prior.amount;
    const bounds = q.match(
      /\b(?:between|from)\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*(?:dollars? )?(?:and|to|-)\s*\$?\s*(\d+(?:\.\d{1,2})?)\b/,
    );
    const comparator = q.match(
      /\b(no more than|no less than|at least|at most|less than|greater than|more than|above|over|below|under|exceeding|up to)\s*\$?\s*(\d+(?:\.\d{1,2})?)\b/,
    );
    if (bounds && !/\d-\d\d-/.test(bounds[0])) {
      p.amount = bounds[1];
      p.upper = bounds[2];
      p.comparison = "between";
    } else if (
      comparator &&
      !/^(?: days?| months?| years?| weeks?)\b/.test(q.slice((comparator.index ?? 0) + comparator[0].length))
    ) {
      p.amount = comparator[2];
      p.comparison = /at least|no less/.test(comparator[1])
        ? "gte"
        : /at most|no more|up to/.test(comparator[1])
          ? "lte"
          : /under|below|less/.test(comparator[1])
            ? "lt"
            : "gt";
    } else if (prior?.comparison && prior.amount === p.amount && !q.includes("$")) {
      p.comparison = prior.comparison;
      p.upper = prior.upper;
    }
    if (
      p.comparison &&
      p.term &&
      /^(?:over|above|under|below|at least|at most|between|more than|less than|greater than|exceeding)/i.test(
        p.term,
      )
    )
      delete p.term;
    if (!/["“]/.test(text)) {
      if (/\b(groceries|grocery|supermarkets?)\b/.test(q)) p.focus = "groceries";
      if (/\b(dining|eating out|restaurants?|takeout)\b/.test(q)) p.focus = "dining";
      if (p.focus) {
        p.purchasesOnly = true;
        p.category = "FOOD_AND_DRINK";
        delete p.term;
      }
    }
    if (/\b(?:double|duplicate) (?:charges?|transactions?|payments?|bills?)|charged twice/.test(q)) {
      p.focus = "duplicates";
      p.purchasesOnly = true;
      if (/(?:double|duplicate|twice)/i.test(p.term ?? "")) delete p.term;
    }
    if (/\b(?:refunds?|reimbursements?)\b/.test(q)) {
      p.focus = "refunds";
      delete p.purchasesOnly;
    }
    if (/\b(?:biggest|largest|most expensive)\b/.test(q) && !p.focus) p.focus = "biggest";
    if (!p.focus && prior?.focus && !/["“]|food|grocery|restaurant/.test(q)) p.focus = prior.focus;
  }
  if (p.tool === "spending" && /top (?:\d+ )?merchants?|where.*shop|which stores?|biggest merchants?/.test(q))
    p.focus = "merchants";
  if (p.tool === "allocation") {
    if (/overweight|above (?:my |their |the )?(?:target|intended)|over (?:my )?target/.test(q))
      p.focus = "overweight";
    else if (/underweight|below (?:my |their |the )?target|under (?:my )?target/.test(q))
      p.focus = "underweight";
    else if (/percent|weight|portion|share of|how much of|proportion/.test(q)) p.focus = "share";
    else if (!p.amount && prior?.focus) p.focus = prior.focus;
  }
  if (["forecast", "growth", "capacity", "taxScenario", "optimize", "stress"].includes(p.tool))
    scenarioParameters(p, q, prior);
}
