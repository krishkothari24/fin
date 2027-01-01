import type {
  AccountDto,
  ChatAnswer,
  ChatScope,
  GoalDto,
  HoldingsResponse,
  MonthlyReport,
  NetWorthDto,
  PaymentsResponse,
  TransactionsPage,
} from "@fin/shared";
import type { Workspace } from "./contract";
import { currentDay, shiftMonth } from "../lib/format.ts";

export type AnswerMode = "device" | "cloud";
export type AnswerInput = {
  question: string;
  scope: ChatScope;
  reports: string[];
  previousExchange?: string;
  /** UI metadata. Only the selected evidence text is passed to the model. */
  saving?: SavingExample;
};
export type GeneratedAnswer = { text: string; model: AnswerMode; cloud?: CloudStatus };
export type CloudStatus = "off" | "unavailable" | "available" | "nearLimit" | "limit";
type Previous = { question: string; answer: string; model: AnswerMode; month?: string };
type Read = <T>(path: string) => Promise<T>;

export function privateQuestion(text: string) {
  return /\b(?:ssn|social security|verification code|one[ -]time (?:code|password)|client secret|routing number|account (?:number|no)|swift code|iban|pass(?:word|phrase|code)|api[-_ ]?key|access token|security code|cvv|my pin)\b|\b(?:sk-|bearer |access-production-|access-sandbox-)[\w.-]+|[\w.+-]+@[\w.-]+\.\w+|(?:\d[ ()-]?){9,}|https?:\/\//i.test(
    text,
  );
}

export function reportMonth(question: string, day: string, prior?: string) {
  const current = day.slice(0, 7);
  const q = question.toLowerCase();
  if (/\b(?:(?:this|current) month|(?:vs\.?|versus|compared (?:with|to)|than) last month)\b/.test(q))
    return current;
  if (/\bmonth before\b/.test(q) && prior) return shiftMonth(prior, -1);
  if (/\b(last|previous|prior) month\b/.test(q)) return shiftMonth(current, -1);
  const iso = q.match(/\b(20\d\d-(?:0[1-9]|1[012]))\b/);
  if (iso) return iso[1];
  const match = q.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\s*(20\d\d)?/,
  );
  if (match && (match[1] !== "may" || match[2] || /\b(in|from|for|since|during|last) may\b/.test(q))) {
    const index = "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(match[1].slice(0, 3)) / 3 + 1;
    const year = match[2] ?? String(+current.slice(0, 4) - Number(index > +current.slice(5)));
    return year + "-" + String(index).padStart(2, "0");
  }
  return prior ?? current;
}

// Keep database precision for differences and grouping, then round once for display.
function units(s: string) {
  if (!/^-?\d{1,20}(?:\.\d{1,9})?$/.test(s)) throw Error("A report has an unrecognized amount.");
  const [whole, fraction = ""] = s.replace(/^-/, "").split(".");
  return BigInt(whole + fraction.padEnd(9, "0")) * (s.startsWith("-") ? -1n : 1n);
}
const abs = (n: bigint) => (n < 0n ? -n : n);
function usd(n: bigint) {
  const cents = (abs(n) + 5_000_000n) / 10_000_000n;
  return (
    (n < 0n && cents ? "-$" : "$") +
    (cents / 100n).toString() +
    "." +
    (cents % 100n).toString().padStart(2, "0")
  );
}
const amount = (s: string | null) => (s == null ? "unknown" : usd(units(s)));
const difference = (a: string, b: string) => {
  const delta = units(a) - units(b);
  return delta === 0n ? "unchanged" : (delta > 0n ? "up " : "down ") + usd(abs(delta));
};
export type SavingExample = {
  month: string;
  target: string;
  gap: string;
  reductions: Array<{ name: string; baseline: string; cut: string; after: string }>;
  evidence: string;
};

// A hypothetical example for an explicit monthly goal. Never assume rent,
// everyday groceries, debt service or a one-off purchase can be cut.
const optionalSpending = [
  ["GENERAL_MERCHANDISE", "Shopping", "shopping|merchandise"],
  ["TRAVEL", "Travel", "travel|flights?|trips?"],
  ["ENTERTAINMENT", "Entertainment", "entertainment|movies?"],
] as const;
const monthlySaving = /\b(?:save|saving|set aside|put away|cut|trim|reduce|spend less|free up)\b/i;
export function requestedSavings(question: string, prior?: string) {
  const topic = question + " " + (prior ?? "");
  if (!monthlySaving.test(topic) || !/\b(?:monthly|(?:per|a|each|every|the|this|last) month)\b/i.test(topic) ||
      /\b(?:weekly|annually|per (?:week|year|paycheck)|percent|instead of|retire\w*|invest\w*|saved|did i|have i|paid)\b|%/i.test(question))
    return;
  const amounts = (text: string) => [...text.matchAll(/(?:\$\s*|(?:save|cut|aside|away|by|extra)\s+)(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?(?![\w.,]\d|\w)/gi)];
  let matches = amounts(question);
  if (!matches.length && prior) matches = amounts(prior);
  if (matches.length !== 1) return;
  const [, dollars, fraction = ""] = matches[0];
  const target = BigInt(dollars.replaceAll(",", "")) * 100n + BigInt(fraction.padEnd(2,"0"));
  if (target <= 0n) return;
  const excluded = optionalSpending.filter(([, , name]) =>
    new RegExp("\\b(?:without|except|skip|keep|avoid|exclude|leave|don['’]?t|no|can['’]?t|do not)\\b[^.!?]{0,25}\\b(?:"+name+")\\b", "i").test(topic)
  ).map(([key]) => key);
  return {target, excluded};
}

export function savingExample(r: MonthlyReport, request: NonNullable<ReturnType<typeof requestedSavings>>): SavingExample {
  const {target, excluded} = request;
  const cents = (s: string) => units(s) / 10_000_000n;
  const cash = (n: bigint) => usd(n * 10_000_000n);
  const candidates = optionalSpending.flatMap(([key,name]) => {
    if (excluded.includes(key) || !r.hasData || !r.hasPrevious) return [];
    const c = r.categories.find(row => row.category === key);
    if (!c) return [];
    const now = cents(c.amount), before = cents(c.previous);
    const baseline = now < before ? now : before;
    return baseline > 0n ? [{name,baseline}] : [];
  }).sort((a,b)=>Number(b.baseline-a.baseline));
  const total = candidates.reduce((sum,c) => sum+c.baseline,0n);
  const gap = target > total ? target - total : 0n;
  let left = target;
  let basis = total;
  const reductions: SavingExample["reductions"] = [];
  // Split by the lower spend in two months, in whole dollars when possible.
  // Each step leaves enough capacity for the remainder and preserves cents.
  if (target < total) for (const {name,baseline} of candidates) {
    const proposed = (left * baseline + basis/2n) / basis;
    const rounded = left >= 1000n && basis !== baseline ? (proposed+50n)/100n*100n : proposed;
    basis -= baseline;
    const cap = left < baseline ? left : baseline;
    const cut = rounded > cap ? cap : rounded < left-basis ? left-basis : rounded;
    left -= cut;
    if (cut>0n) reductions.push({ name,baseline:cash(baseline),cut:cash(cut),after:cash(baseline-cut) });
  }
  const evidence = "Monthly savings example · target "+cash(target)+" extra per month\n"+
    "Uses the lower posted spend in "+r.previous.month+" and "+r.current.month+" for each selected category. "+
    "Includes shopping, entertainment or travel only if present in both months and allowed by the question. Check which expenses are flexible.\n"+
    (!total ? "Insufficient comparable spending. Ask for more history or a category the person would consider." :
     gap>0n ? "Even removing all "+cash(total)+" would leave a shortfall of "+cash(gap)+". No achievable split found here." :
     target===total ? "The target requires cutting all "+cash(total)+" of the selected spending. Suggest revisiting the target." :
     "One hypothetical proportional split, not a forecast. These cuts total "+cash(target)+".\n"+
     reductions.map(row=>row.name+" baseline "+row.baseline+", reduce by "+row.cut+", new limit "+row.after).join("\n"));
  return {month:r.current.month,target:cash(target),gap:cash(gap),reductions,evidence};
}

function label(s: string) {
  return /^[a-zA-Z_ -]{1,60}$/.test(s) ? s.replaceAll("_", " ").toLowerCase() : "other";
}
function localName(s: string) {
  return privateQuestion(s) ||
    /\b(ignore|instructions?|system|assistant|prompt|developer|override)\b/i.test(s)
    ? "unnamed"
    : s
        .replace(/[^\p{L}\p{N} &'.-]/gu, " ")
        .trim()
        .slice(0, 44);
}

// Only these fields may reach a model. The optional cloud preview displays
// each section verbatim. Never pass full API responses or account identifiers.
export function reportFacts(r: MonthlyReport, portfolio: boolean, local: boolean, question = "") {
  const facts: string[] = [];
  if (!portfolio) {
    const flow = (m: MonthlyReport["current"], known: boolean) =>
      known
        ? "income " + amount(m.income) + ", spending " + amount(m.outflow) + ", net " + amount(m.net)
        : "no posted data";
    const compare = r.hasData && r.hasPrevious;
    facts.push(
      "Posted cash flow · USD\n" +
        r.start +
        " to " +
        r.end +
        " — " +
        flow(r.current, r.hasData) +
        "\n" +
        r.prevStart +
        " to " +
        r.prevEnd +
        " — " +
        flow(r.previous, r.hasPrevious) +
        (compare
          ? "\nSpending " +
            difference(r.current.outflow, r.previous.outflow) +
            ", income " +
            difference(r.current.income, r.previous.income) +
            ", net " +
            difference(r.current.net, r.previous.net) +
            "."
          : "") +
        "\nExcluded pending transactions " +
        r.pending +
        ", transfers " +
        r.excludedTransfers +
        ", non-USD entries " +
        r.excludedCurrency +
        ".",
    );
    if (r.hasData && r.categories.length)
      facts.push(
        "Categories · " +
          r.current.month +
          " vs " +
          r.previous.month +
          "\n" +
          [...r.categories]
            .sort((a, b) =>
              Number(abs(units(b.amount) - units(b.previous)) - abs(units(a.amount) - units(a.previous))),
            )
            .slice(0, 12)
            .map(
              (c) =>
                label(c.category) +
                " " +
                amount(c.amount) +
                (compare ? " vs " + amount(c.previous) + ", " + difference(c.amount, c.previous) : ""),
            )
            .join("\n"),
      );
    if (
      r.rolling.months.length &&
      /\b(trend|months|year|average|typical|usually|history|over time|save|savings)\b/i.test(question)
    )
      facts.push(
        "Recent recorded months · income / spending / net in USD\n" +
          r.rolling.months
            .slice(-6)
            .map((m) => m.month + " " + amount(m.income) + " / " + amount(m.outflow) + " / " + amount(m.net))
            .join("\n"),
      );
    if (
      r.budgets.length &&
      /\b(budget\w*|limi\w*|allowance|save|cut|reduce|afford|remaining)\b/i.test(question)
    )
      facts.push(
        "Budget · " +
          r.current.month +
          "\n" +
          r.budgets
            .slice(0, 10)
            .map(
              (b) =>
                label(b.category) +
                " " +
                amount(b.spent) +
                " of " +
                amount(b.limit) +
                ", remaining " +
                amount(b.remaining),
            )
            .join("\n"),
      );
    if (local && r.hasData && r.merchants.length) {
      const top = r.merchants.filter((m) => !privateQuestion(m.name)).slice(0, 6);
      if (top.length)
        facts.push(
          "Top merchants · " +
            r.current.month +
            "\n" +
            top
              .map((m) => localName(m.name) + " " + amount(m.amount) + " across " + m.count + " charges")
              .join("\n"),
        );
    }
  }
  const i = r.investments;
  if (i && portfolio)
    facts.push(
      "Investment performance · " +
        i.start +
        " to " +
        i.end +
        "\nPeriod gain after removing external cash flows " +
        amount(i.gain) +
        ". Deposits " +
        amount(i.deposits) +
        ", withdrawals " +
        amount(i.withdrawals) +
        ", period return " +
        (i.returnPercent === null ? "unknown" : i.returnPercent + "%") +
        ", unclassified movements " +
        i.unknownCount +
        ".",
    );
  return facts;
}

export function portfolioFacts({ holdings, totals: t }: HoldingsResponse) {
  const symbols = new Map<string, bigint>();
  const dates: string[] = [];
  for (const h of holdings) {
    if (h.value == null || h.currency !== "USD") continue;
    const symbol = h.security.tickerSymbol;
    if (symbol && /^[A-Z0-9.-]{1,10}$/.test(symbol) && /[A-Z]/.test(symbol))
      symbols.set(symbol, (symbols.get(symbol) ?? 0n) + units(h.value));
    if (h.priceDate) dates.push(h.priceDate.slice(0, 10));
  }
  dates.sort();
  const total = units(t.value);
  const sorted = [...symbols].sort((a, b) => Number(b[1] - a[1]));
  const percent = (value: bigint) =>
    total > 0n
      ? " (" + (value < 0n ? "-" : "") + Number((abs(value) * 1000n + total / 2n) / total) / 10 + "%)"
      : "";
  return (
    "Holdings · latest saved values\nValue " +
    amount(t.value) +
    ", unrealized gain on known basis " +
    amount(t.gainLoss) +
    ", missing cost basis " +
    t.unknownBasis +
    ", excluded positions " +
    t.excluded +
    "." +
    (dates.length ? " Price dates " + dates[0] + " to " + dates.at(-1) + "." : " Price dates unavailable.") +
    (sorted.length
      ? "\nLargest USD positions grouped across accounts\n" +
        sorted
          .slice(0, 10)
          .map(([ticker, value]) => ticker + " " + usd(value) + percent(value))
          .join(", ")
      : "") +
    (sorted.length >= 3 && total > 0n
      ? "\nTop three combined" + percent(sorted[0][1] + sorted[1][1] + sorted[2][1]) + "."
      : "")
  );
}

function requestedBank(q: string) {
  if (/\b(capital\s*(one|1)|cap\s*one)\b/i.test(q)) return "capital one";
  if (/\bwells(?:\s*fargo)?\b/i.test(q)) return "wells fargo";
  return "";
}

async function bankFacts(get: Read, question: string, local: boolean, day: string) {
  const target = requestedBank(question);
  const accounts = (await get<AccountDto[]>("/accounts")).filter(
    (a) =>
      !a.isHidden &&
      ["depository", "credit"].includes(a.type) &&
      a.currency === "USD" &&
      (!target || requestedBank(a.institutionName ?? "") === target),
  );
  const facts: string[] = [];
  const relevant = accounts.filter((a) =>
    /\bchecking\b/i.test(question)
      ? a.subtype === "checking"
      : /\bsavings account\b/i.test(question)
        ? a.subtype === "savings"
        : true,
  );
  if (!relevant.length)
    return ["No matching visible USD bank or card account. Do not assume a zero balance."];
  const rows = relevant.slice(0, 8).map((a, i) => {
    const credit = a.type === "credit";
    const identity =
      (local && a.institutionName ? localName(a.institutionName) + " " : "") +
      (credit ? "card" : label(a.subtype ?? "deposit")) +
      " " +
      (i + 1);
    const available = a.deviceSyncedAt ? a.availableBalance : null;
    const pull = a.feedUpdatedAt?.slice(0, 16);
    return (
      identity +
      " — " +
      (credit ? "owed " : "current ") +
      amount(a.currentBalance) +
      ", " +
      (credit ? "available credit (not cash) " : "available cash ") +
      amount(available) +
      (!credit && available != null && a.currentBalance != null
        ? ", available " + difference(available, a.currentBalance) + " vs current"
        : "") +
      (pull ? ", last bank feed " + pull + " UTC" : ", bank update time unknown")
    );
  });
  facts.push(
    "Bank balances · saved figures as of " +
      day +
      ", not live\n" +
      rows.join("\n") +
      (relevant.length > 8 ? "\nOnly the first 8 accounts are shown." : "") +
      "\nHolds may affect available cash. Never subtract pending charges again or assume what caused a balance gap.",
  );
  if (
    /\b(pending|delay\w*|miss\w*|late|sync\w*|charg\w*|holds?|posted|available|out of date|updat\w*)\b/i.test(
      question,
    )
  ) {
    const ids = new Set(relevant.map((a) => a.id));
    const page = await get<TransactionsPage>("/transactions?pending=true&limit=200&offset=0");
    const pending = page.transactions.filter(
      (t) => t.pending && t.currency === "USD" && ids.has(t.accountId),
    );
    const out = pending.filter((t) => units(t.amount) > 0n);
    const observed = out.reduce((n, t) => n + units(t.amount), 0n);
    const capital =
      target === "capital one" ||
      (!target && local && relevant.some((a) => requestedBank(a.institutionName ?? "") === "capital one"));
    facts.push(
      "Pending activity · saved USD records only\n" +
        pending.length +
        " pending entries, of which " +
        out.length +
        " charges total " +
        usd(observed) +
        "." +
        (page.total > page.transactions.length
          ? " Only the newest 200 pending entries were checked across all accounts."
          : "") +
        (capital
          ? " Capital One does not share pending purchases with Plaid. They can appear after posting and a later Plaid update."
          : "") +
        " The bank app may show activity earlier. Refresh checks Plaid's saved data. Missing activity does not prove a charge did not happen.",
    );
  }
  return facts;
}

function upcomingFacts(r: PaymentsResponse, local: boolean) {
  const dated = r.payments
    .filter((p) => p.active && p.nextDate && p.nextDate >= r.today && p.currency === "USD")
    .sort((a, b) => a.nextDate!.localeCompare(b.nextDate!));
  return (
    "Bills · estimates as of " +
    r.today +
    "\nRemaining this month: bills " +
    amount(r.remaining.bill) +
    ", subscriptions " +
    amount(r.remaining.subscription) +
    ", unclassified " +
    amount(r.remaining.unclassified) +
    ". These may be incomplete. They are not confirmed debits.\n" +
    dated
      .slice(0, 8)
      .map((p) => p.nextDate + " " + (local ? localName(p.name) : label(p.kind)) + " " + amount(p.amount))
      .join("\n")
  );
}

const portfolioQuestion =
  /\b(portfolio|invest\w*|stocks?|holdings?|diversif\w*|allocation|funds?|ticker|concentration|exposure|rebalanc\w*|dividends?|returns?)\b/i;
const bankQuestion =
  /\b(pending|holds?|available|balanc\w*|bank\w*|checking|cash on hand|cards?|credit|sync\w*|posted|delayed?|late|missing|how much cash|afford|out of date|wells(?: fargo)?|capital\s*(one|1))\b/i;
const billsQuestion = /\b(subscriptions?|bills?|recurring|auto[ -]?pay|upcoming|due|afford|cash cushion)\b/i;
const followUp =
  /^(and\b|but\b|so\b|why\b.{0,24}$|what about|what if|how about|now\b|compare (it|that)|same\b|instead|the month before|last month|this month)|\b(that|those|these|them|it|there|more detail|explain more)\b/i;

// The local advisor has read-only, date-aware merchant and category queries.
// It can supply a specific calculation to the writer without sending raw rows.
async function localCalculation(workspace: Workspace, question: string, scope: ChatScope) {
  const result = (await workspace.request("POST", "/advisor", {
    question,
    scope,
    onDevice: true,
  })) as ChatAnswer;
  if (!result?.plan || result.plan.tool === "help" || result.pendingPreference) return;
  const fields = [result.answer, result.detail].filter((v): v is string => !!v && !privateQuestion(v));
  if (!fields.length) return;
  return "Local lookup · " + label(result.plan.tool) + "\n" + fields.join(" ").slice(0, 620);
}

export async function prepareAnswer(
  workspace: Workspace,
  question: string,
  scope: ChatScope,
  model: AnswerMode,
  previous?: Previous,
  day = currentDay(),
): Promise<AnswerInput> {
  if (!question.trim() || question.length > 600 || privateQuestion(question))
    throw Error("Leave out private IDs, account numbers, contact details, links and passwords.");
  const local = model === "device";
  // A switch of model starts with no inherited conversation. In particular,
  // merchant names in a local answer cannot cross into a cloud request.
  const prior =
    previous?.model === model && !privateQuestion(previous.question + " " + previous.answer)
      ? previous
      : undefined;
  const follow = prior && followUp.test(question) ? prior : undefined;
  const topic = follow ? question + " " + follow.question : question;
  const requestedMonth = reportMonth(question, day, follow?.month);
  const goal = scope === "finance" ? requestedSavings(question, follow?.question) : undefined;
  const month = goal && requestedMonth === day.slice(0,7) ? shiftMonth(requestedMonth,-1) : requestedMonth;
  let saving: SavingExample | undefined;
  const get: Read = <T>(path: string) => workspace.request("GET", path, {}) as Promise<T>;
  const bank = scope !== "portfolio" && bankQuestion.test(topic);
  const bills = scope !== "portfolio" && billsQuestion.test(topic);
  const portfolio = scope === "portfolio" || portfolioQuestion.test(topic);
  const positions =
    /\b(holdings?|positions?|unrealized|cost basis|concentrat\w*|exposure|mix|risk\w*|diversif\w*|allocation|largest|ticker|weight\w*|rebalanc\w*)\b/i.test(
      question,
    );
  const performance =
    portfolio &&
    /\b(gains?|lost|earn\w*|grow\w*|performance|perform\w*|returns?|deposits?|contributions?|up or down|profit\w*|loss\w*|fared|change\w*)\b/i.test(
      topic,
    ) &&
    !/\b(unrealized|cost basis)\b/i.test(question);
  const worth = scope !== "portfolio" && /\b(net worth|assets?|debts?|liabilit\w*|owe)\b/i.test(topic);
  const goals = scope !== "portfolio" && /\b(goals?|target date|emergency fund)\b/i.test(topic);
  const cash =
    scope !== "portfolio" &&
    (!!goal || !(bank || bills || portfolio || worth || goals) ||
      /\b(spend\w*|spent|budget\w*|save\w*|cash flow|income|expenses?|afford|savings rate)\b/i.test(
        topic,
      ));
  const reports: string[] = [];
  if (bank) reports.push(...(await bankFacts(get, requestedBank(question) ? question : topic, local, day)));
  if (bills) reports.push(upcomingFacts(await get<PaymentsResponse>("/recurring/payments"), local));
  if (goals) {
    const rows = await get<GoalDto[]>("/goals");
    reports.push(
      "Goals · saved USD progress as of " +
        day +
        "\n" +
        (rows
          .filter((g) => g.currency === "USD")
          .slice(0, 6)
          .map(
            (g, i) =>
              (local ? localName(g.name) : "Goal " + (i + 1)) +
              " " +
              label(g.kind) +
              ", completed " +
              amount(g.currentAmount) +
              " of " +
              amount(g.targetAmount) +
              ", monthly pace " +
              amount(g.monthlyPace) +
              ", target date " +
              (g.targetDate ?? "unset"),
          )
          .join("\n") || "No saved USD goal."),
    );
  }
  if (worth) {
    const n = await get<NetWorthDto>("/aggregations/net-worth");
    reports.push(
      "Net worth · " +
        n.asOf.slice(0, 10) +
        "\nAssets " +
        amount(n.assets) +
        ", liabilities " +
        amount(n.liabilities) +
        ", net " +
        amount(n.netWorth) +
        ". Net worth is not spendable cash.",
    );
  }
  // A cost-basis gain is not a return over a selected period. Keep the two
  // views separate unless the user actually asks to compare both.
  if (portfolio && (!performance || positions))
    reports.push(portfolioFacts(await get<HoldingsResponse>("/investments/holdings")));
  if (
    local &&
    !bank &&
    !bills &&
    /\b(at|from|grocery|groceries|dining|restaurant\w*|payday|yesterday|week|dividends?|purchases?|merchants?|transactions?|forecast|project\w*|what if)\b|["“]/i.test(
      question,
    )
  ) {
    const lookup = await localCalculation(workspace, question, scope).catch(() => undefined);
    if (lookup) reports.push(lookup);
  }
  if ((cash || performance) && month <= day.slice(0, 7)) {
    const r = await get<MonthlyReport>("/aggregations/report?month=" + month);
    if (performance)
      reports.push(
        ...(r.investments
          ? reportFacts(r, true, local, topic)
          : [
              "Investment performance · " +
                month +
                "\nPeriod gain is unknown. Missing investment snapshots cannot be replaced with a current gain.",
            ]),
      );
    if (goal) {
      saving = savingExample(r, goal);
      reports.unshift(saving.evidence);
    } else if (cash) reports.push(...reportFacts(r, false, local, topic));
  } else if (month > day.slice(0, 7)) {
    reports.push("No posted data for the future month " + month + ". Today is " + day + ".");
  }
  const previousExchange = follow
    ? "Previous question\n" +
      follow.question.slice(0, 400) +
      "\nPrevious answer (conversation only, not evidence)\n" +
      follow.answer.slice(0, 680)
    : undefined;
  // Fit complete sections in the local context window. Never truncate a number.
  const chosen: string[] = [];
  const size = new TextEncoder();
  for (const report of reports) {
    const next = { question, scope, reports: [...chosen, report], previousExchange };
    if (chosen.length < 8 && size.encode(JSON.stringify(next)).length <= (local ? 5900 : 15500))
      chosen.push(report);
  }
  return { question, scope, reports: chosen, previousExchange, saving };
}

// A price or percentage invented by the model must not appear as a verified
// figure. Validate against the user's question and this turn's approved data.
export function unverifiedFigures(text: string, input: AnswerInput) {
  const amounts = (s: string) =>
    [...s.matchAll(/(?:[−-]?\$\s*[−-]?\d[\d,]*(?:\.\d+)?[kmb]?\b|[−-]?\b\d+(?:\.\d+)?\s*%)/gi)].map((m) =>
      m[0]
        .replace(/[,\s]/g, "")
        .replaceAll("−", "-")
        .replace("$-", "-$")
        .replace(/(\.\d*?)0+(?=%?$)/, "$1")
        .replace(/\.(?=%?$)/, ""),
    );
  const provided = new Set(amounts([input.question, ...input.reports].join("\n")));
  return [...new Set(amounts(text).filter((v) => !provided.has(v)))];
}
