import type { FrontierTurn } from "./frontier";
import { frontierModels } from "@fin/shared";
import { quantities } from "./parameters";
import { allowed, blocked, enrich, nextPeriod, portfolioTools, selectTool } from "./language";
import { modelMessages, ModelOptions, Proposal, proposalSchema, structured } from "./protocol";
import { Injectable, Optional } from "@nestjs/common";
import { TrialModel } from "../local/trial-model";
import { ConfigService } from "@nestjs/config";
import { ChatPlan, ChatScope, FinanceTool, tools } from "@fin/shared";
import { z } from "zod";
import { today, lastDay, monthOf, plusDays } from "../calendar";

const amountPattern = /^\d{1,10}(\.\d{1,2})?$/;
export const planSchema = z
  .object({
    comparison: z.enum(["gt", "gte", "lt", "lte", "between"]).optional(),
    upper: z.string().regex(amountPattern).optional(),
    focus: z
      .enum([
        "groceries",
        "dining",
        "share",
        "overweight",
        "underweight",
        "refunds",
        "biggest",
        "merchants",
        "duplicates",
      ])
      .optional(),
    months: z.int().min(1).max(600).optional(),
    rate: z.number().min(-100).max(100).optional(),
    initial: z.string().regex(amountPattern).optional(),
    payment: z.string().regex(amountPattern).optional(),
    shares: z
      .string()
      .regex(/^\d{1,10}(?:\.\d{1,6})?$/)
      .optional(),
    saleAll: z.boolean().optional(),
    salePercent: z.number().min(0).max(100).optional(),
    clarify: z.enum(["sale", "rates", "scenario", "date", "currency"]).optional(),
    explain: z.boolean().optional(),
    average: z.boolean().optional(),
    oneOff: z.boolean().optional(),
    extraPayment: z.boolean().optional(),
    extraSpending: z.string().regex(amountPattern).optional(),
    reduction: z.string().regex(amountPattern).optional(),
    reserve: z.number().min(0).max(36).optional(),
    exclude: z
      .array(z.string().regex(/^[A-Z0-9.-]{1,12}$/))
      .max(24)
      .optional(),
    activityType: z.enum(["dividends", "realized"]).optional(),
    purchasesOnly: z.boolean().optional(),
    avoidLosses: z.boolean().optional(),
    tool: z.enum(tools),
    term: z.string().max(120).optional(),
    amount: z.string().regex(amountPattern).optional(),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    account: z.string().max(240).optional(),
    start: z.iso.date().optional(),
    end: z.iso.date().optional(),
    category: z.string().max(60).optional(),
  })
  .strict();
const calendarDay = z.iso.date();
const invalidPeriod = ({ start, end }: Partial<ChatPlan>) =>
  [start, end].some((date) => date && (date < "1900-01-01" || !calendarDay.safeParse(date).success)) ||
  (!!start && !!end && start > end);

const headings = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const categories: Record<string, RegExp> = {
  FOOD_AND_DRINK: /\b(food|dining|groceries|restaurants?|eating out)\b/i,
  RENT_AND_UTILITIES: /\b(rent|utilities|housing)\b/i,
  TRANSPORTATION: /\b(transit|transportation|gas)\b/i,
  GENERAL_MERCHANDISE: /\b(shopping|merchandise)\b/i,
  ENTERTAINMENT: /\bentertainment\b/i,
  TRAVEL: /\btravel\b/i,
  MEDICAL: /\bmedical\b/i,
};
export function range(q: string, day: string): Partial<ChatPlan> {
  const month = monthOf(day);
  const half = q.match(/\b(first|second) half of (\w+)(?: (\d{4}))?\b/);
  if (half && headings.some((m) => m === half[2] || m.slice(0, 3) === half[2])) {
    const matched = range(half[2] + (half[3] ? " " + half[3] : ""), day);
    const m = matched.start!.slice(0, 7);
    return half[1] === "first" ? { start: m + "-01", end: m + "-15" } : { start: m + "-16", end: lastDay(m) };
  }
  const quarter = q.match(/\bq([1-4])(?:\s*(\d{4}))?\b/);
  if (quarter) {
    const ym = (quarter[2] ?? day.slice(0, 4)) + "-" + String((+quarter[1] - 1) * 3 + 1).padStart(2, "0");
    return { start: ym + "-01", end: lastDay(monthOf(ym + "-01", 2)) };
  }
  if (/\b(?:since|from) (?:the )?beginning of (?:the )?year\b/.test(q))
    return { start: day.slice(0, 4) + "-01-01", end: day };
  if (/\blast weekend\b/.test(q)) {
    const sunday = plusDays(day, -(new Date(day).getUTCDay() || 7));
    return { start: plusDays(sunday, -1), end: sunday };
  }
  if (/\b(?:last|past|previous) (\d{1,2}) (?:full|complete|completed) months?\b/.test(q)) {
    const count = Number(q.match(/(\d{1,2}) (?:full|complete|completed) months?\b/)?.[1]);
    if (count)
      return {
        start: monthOf(day, -count) + "-01",
        end: plusDays(month + "-01", -1),
      };
  }
  if (/\b(?:the month before (?:last|that)|two months ago|2 months ago)\b/.test(q)) {
    return { start: monthOf(day, -2) + "-01", end: lastDay(monthOf(day, -2)) };
  }
  const pair = q.match(
    /\b(?:from|between) ([a-z]{3,9}(?: 20\d\d)?) (?:and|to|through|until) ([a-z]{3,9}(?: 20\d\d)?)\b/,
  );
  if (
    pair &&
    pair
      .slice(1)
      .every((part) => headings.some((m) => part.split(" ")[0] === m || part.split(" ")[0] === m.slice(0, 3)))
  ) {
    const end = range(pair[2], day).end!;
    const start = range(pair[1], end).start!;
    return { start, end };
  }
  if (/\bthis month\b/.test(q) && /\b(?:last|previous) month\b/.test(q))
    return { start: month + "-01", end: day };
  if (/\bnext week\b/.test(q)) {
    const start = plusDays(day, 7 - ((new Date(day).getUTCDay() + 6) % 7));
    return { start, end: plusDays(start, 6) };
  }
  if (/\bnext month\b/.test(q)) {
    const next = monthOf(day, 1);
    return { start: next + "-01", end: lastDay(next) };
  }
  const upcoming = q.match(/\bnext (\d{1,3}) days?\b/);
  if (upcoming && Number(upcoming[1]) > 0) return { start: day, end: plusDays(day, Number(upcoming[1]) - 1) };
  if (/\b(?:all time|ever|all my history)\b/.test(q)) return { start: "1900-01-01", end: day };
  const dates = q.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  if (dates) return { start: dates[0], end: dates[1] ?? dates[0] };
  const ym = q.match(/\b((?:19|20)\d{2}-(?:0[1-9]|1[0-2]))\b/)?.[1];
  if (ym) return { start: ym + "-01", end: ym === month ? day : lastDay(ym) };
  const date = q.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d\d))?\b/);
  if (date) {
    const year = date[3] ? (date[3].length === 2 ? "20" : "") + date[3] : day.slice(0, 4);
    const iso = year + "-" + date[1].padStart(2, "0") + "-" + date[2].padStart(2, "0");
    return { start: iso, end: iso };
  }
  if (/\b(?:this|last) week\b/.test(q)) {
    const monday = plusDays(day, -((new Date(day).getUTCDay() + 6) % 7));
    return q.includes("last week")
      ? { start: plusDays(monday, -7), end: plusDays(monday, -1) }
      : { start: monday, end: day };
  }
  const weekday = q.match(/\b(?:(last|this) )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (weekday) {
    const index = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(
      weekday[2],
    );
    const diff = (7 + new Date(day).getUTCDay() - index) % 7;
    const date = plusDays(day, -(diff || (weekday[1] === "last" ? 7 : 0)));
    return { start: date, end: date };
  }
  if (/\b(?:the )?day before yesterday\b/.test(q))
    return { start: plusDays(day, -2), end: plusDays(day, -2) };
  if (/yesterday/.test(q)) return { start: plusDays(day, -1), end: plusDays(day, -1) };
  if (/\btoday\b/.test(q)) return { start: day, end: day };
  const priorMonths = q.match(/\b(?:last|past) (\d{1,2}) months\b/);
  if (priorMonths && Number(priorMonths[1]) > 0)
    return {
      start: monthOf(day, 1 - Number(priorMonths[1])) + "-01",
      end: day,
    };
  if (/\b(?:last|this|the) quarter\b/.test(q)) {
    const first = monthOf(day, -((Number(month.slice(5)) - 1) % 3));
    return q.includes("last quarter")
      ? { start: monthOf(first, -3) + "-01", end: plusDays(first + "-01", -1) }
      : { start: first + "-01", end: day };
  }
  const recent = q.match(/(?:last|past) (\d{1,3}) days?/);
  if (recent) return { start: plusDays(day, 1 - Number(recent[1])), end: day };
  if (/\b(last|previous) month\b/.test(q))
    return { start: monthOf(day, -1) + "-01", end: lastDay(monthOf(day, -1)) };
  if (/\b(this month|month to date|mtd)\b/.test(q)) return { start: month + "-01", end: day };
  if (/\b(this year|annual|ytd|year to date)\b/.test(q))
    return { start: day.slice(0, 4) + "-01-01", end: day };
  if (/\blast year\b/.test(q)) {
    const year = Number(day.slice(0, 4)) - 1;
    return { start: year + "-01-01", end: year + "-12-31" };
  }
  const yr = q.match(/\b(19|20)\d\d\b/)?.[0];
  const clean = yr ? q.replace(yr, "") : q;
  const idx = headings.findIndex((m) =>
    m === "may"
      ? /\b(?:in|during|for|since|through|from|of) may\b|\bmay\s+\d{1,2}\b|^may[?!. ]*$/.test(clean.trim()) ||
        (yr !== undefined && /\bmay\s+(?:19|20)\d{2}\b/.test(q))
      : new RegExp("\\b(?:" + m + "|" + m.slice(0, 3) + ")\\b").test(clean),
  );
  if (idx >= 0) {
    const mm = String(idx + 1).padStart(2, "0");
    const ym = (yr ?? String(Number(day.slice(0, 4)) - (mm > month.slice(5) ? 1 : 0))) + "-" + mm;
    const dd = clean.match(
      new RegExp(
        "\\b(?:" + headings[idx] + "|" + headings[idx].slice(0, 3) + ")\\s+(\\d{1,2})(?:st|nd|th|rd)?\\b",
      ),
    )?.[1];
    if (dd) {
      const d = ym + "-" + dd.padStart(2, "0");
      return { start: d, end: d };
    }
    return { start: ym + "-01", end: ym === month ? day : lastDay(ym) };
  }
  if (yr) return { start: yr + "-01-01", end: yr + "-12-31" };
  return {};
}

function positionSymbol(text: string, model?: string) {
  const skip = new Set([
    "IRA",
    "USD",
    "YTD",
    "MTD",
    "ETF",
    "ETFS",
    "AM",
    "PM",
    "APR",
    "FIFO",
    "ROTH",
    "ANY",
    "TAX",
    "STOCK",
    "STOCKS",
    "ALL",
    "MY",
    "THE",
    "MYSELF",
    "GAIN",
    "GAINS",
    "LOSS",
    "LOSSES",
    "IF",
    "I",
    "US",
    "Q1",
    "Q2",
    "Q3",
    "Q4",
    "YTD",
    "ALL",
    "DCA",
    "ROI",
    "APY",
    "HSA",
    "SEP",
    "OCT",
    "DEC",
    "NOV",
    "JAN",
    "FEB",
    "MAR",
    "APR",
    "JUN",
    "JUL",
    "AUG",
    "MAY",
    "FUND",
    "TAXABLE",
    "RISK",
    "AGI",
    "AND",
    "IN",
    "MY",
    "WITH",
    "AT",
    "ON",
    "FROM",
    "FOR",
    "OR",
  ]);
  const code = text.match(/\b[A-Z][A-Z0-9.-]{0,9}\b/g)?.find((t) => !skip.has(t) && t !== "I" && t !== "A");
  if (code) return code;
  const ticker = text.match(/(?:\$|\bticker\s+)([a-z][a-z0-9.-]{0,9})\b/i)?.[1];
  if (ticker && !skip.has(ticker.toUpperCase())) return ticker.toUpperCase();
  if (/^(?:and |how about |what about )?[a-z]{1,5}\??$/i.test(text)) {
    const word = text
      .replace(/^(?:and |how about |what about )/i, "")
      .replace("?", "")
      .toUpperCase();
    if (
      !skip.has(word) &&
      !["HELLO", "WHY", "HEY", "BILLS", "SHOW", "CASH", "HELP", "FOOD", "WHEN"].includes(word)
    )
      return word;
  }
  if (
    model &&
    /^[a-zA-Z][a-zA-Z0-9.-]{0,9}$/.test(model) &&
    !skip.has(model.toUpperCase()) &&
    text
      .toLowerCase()
      .split(/[^a-zA-Z0-9.-]+/)
      .includes(model.toLowerCase())
  )
    return model.toUpperCase();
  return undefined;
}

function merchant(text: string, model?: string) {
  const quoted = text.match(/["“]([^"”]{1,120})["”]/)?.[1];
  if (quoted) return quoted;
  const clean = (s?: string) => {
    const name = s
      ?.trim()
      .replace(/[?.!]+$/, "")
      .replace(
        /^(?:(?:please|show|find|what|was|is|about|how|much|did|me|my|that|the|last|latest|recent|all|this|a|an|tell|any|i|spent)\s+)+/i,
        "",
      );
    if (!name || name.length > 100 || !/[a-z]/i.test(name) || !/^[a-z]/i.test(name)) return;
    if (
      /\b(?:purchases?|charges?|payments?|transactions?|spent|accounts?|today|yesterday|months?|week|days?|this|that|last|year|recent|latest|biggest|largest|expensive|refunds?|anything|checking|savings|credit card|income|at|from|for|on|about|me|my|in|any|show|find|the|all|what|time|morning|afternoon|evening|night|around)\b|\d:\d/i.test(
        name,
      )
    )
      return;
    if (
      headings.some((m) => name.toLowerCase().split(" ").includes(m) || name.toLowerCase() === m.slice(0, 3))
    )
      return;
    return name;
  };
  const merchantText = text
    .replace(
      /^(?:find|search(?: for)?|show(?: me)?)\s+(?:my |any |all )?(?:purchases?|charges?|payments?|transactions?)\s+/i,
      "",
    )
    .replace(
      /\s+(?:in\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|q[1-4])(?:\s+\d{4})?[?.!]*$/i,
      "",
    )
    .replace(
      /\s+(?:over|under|above|below|more than|less than|at least|at most|no more than|between)\s+\$?\d.*$/i,
      "",
    );
  const phrase = merchantText.match(
    /(?:\bat |\bfrom |\bfor |\bpaid to |\bpayment to |\bfind |\bsearch |\bspen[dt] on |\bcharges? (?:by |on ))([a-z][a-z0-9 ’'&.-]{0,80}?)(?=\s+(?:on|at|this|that|last|from|in|for|yesterday|today|during|over|between|since|around|charges?|transactions?|purchases?)\b|[?!.]*$)/i,
  )?.[1];
  const prefix = merchantText.match(/^([^$?]{1,100}?)\s+(?:charges?|transactions?|purchases?)\b/i)?.[1];
  return clean(phrase) ?? clean(prefix) ?? clean(model);
}

export function interpret(
  question: string,
  scope: ChatScope,
  previous?: ChatPlan,
  day = today(),
  model?: Proposal,
): ChatPlan {
  const q = quantities(question).trim();
  if (blocked(question, scope)) return { tool: "help" };
  const unquoted = q.replace(/["“][^"”]+["”]/g, "");
  if (
    /(?:[€£¥]\s*\d|\d\s*(?:eur|gbp|cad|aud|jpy|inr|chf)\b|\b(?:in|to) (?:euros?|pounds sterling|(?:canadian|australian) dollars?|eur|gbp|cad|aud|jpy|inr|chf)\b|\b(?:eur|gbp|cad|aud|jpy|inr|chf) (?:activity|payments?|transactions?|balances?|spend(?:ing)?|purchases?)\b)/.test(
      unquoted,
    )
  )
    return { tool: "help", clarify: "currency" };
  if (
    previous &&
    allowed(previous.tool, scope) &&
    /^(?:why|how so|show (?:me )?(?:the |your )?(?:math|calculation|work|sources?|breakdown)|how (?:did you |do you |was (?:this|that|it) |is (?:that|this|it) )(?:calculate|compute|figure|work|get|arrive|determine)|where did (?:that|this|those|these) (?:come|number|amount|figure)|(?:can you |please )?(?:explain|break down|walk me through) (?:this|that|it|your|the|those))(?:d?\b.{0,55})[?.!]*$/i.test(
      q,
    ) &&
    !/unique|purchase|ticker|\$|%/.test(q)
  ) {
    if (invalidPeriod(previous)) return { tool: "help", clarify: "date" };
    return { ...previous, explain: true };
  }
  const follow =
    !!previous &&
    /^(?:back to |go back |like before|use |try |make (?:that|it) |change (?:that|it) to |(?:at )?[-$]?\d+(\.\d+)?\s*(?:%|shares?|months?|years?)|and |how about |what about |same |only |just |instead |now |what if |show (me )?(those|them)|(?:what|which) (?:ones|account|card|bank)|was (?:that|there)|any similar |how much was (?:it|that)|the month before|when was|where was|last month|this month|yesterday|on )|\b(that one|those|them|that purchase|it cost|was it)\b/.test(
      q,
    );
  const cleanTime = unquoted.replace(/\$\s*[\d,.]+/g, "");
  const period =
    follow && previous?.start && /the (?:month|one) before|prior to that/.test(q)
      ? range("last month", previous.start)
      : (nextPeriod(cleanTime, day) ?? range(cleanTime, day));
  if (period.start && /\bsince\b/.test(q)) period.end = day;
  if (invalidPeriod(period)) return { tool: "help", clarify: "date" };
  if (scope === "finance" && (
    /\b(?:monthly close|month.end close|close (?:my books|last month|this month)|reconcile (?:my books|last month|this month)|(?:missing|unverified) statement (?:days|coverage)|unmatched transfers?|(?:possible|potential) duplicates?)\b/.test(q) ||
    (follow && previous?.tool === "monthlyClose" && !!period.start)
  )) {
    const month = period.start ? monthOf(period.start) : monthOf(day, -1);
    if (month > monthOf(day)) return { tool: "help", clarify: "date" };
    return { tool: "monthlyClose", start: month + "-01", end: month === monthOf(day) ? day : lastDay(month) };
  }
  const clock = q.match(/\b(\d{1,2})(?::(\d\d)\s*(am|pm)?|\s*(am|pm))\b/);
  const suffix = clock?.[3] ?? clock?.[4];
  const time = clock
    ? String(suffix ? (Number(clock[1]) % 12) + (suffix === "pm" ? 12 : 0) : Number(clock[1])).padStart(
        2,
        "0",
      ) +
      ":" +
      (clock[2] ?? "00")
    : undefined;
  const amount = q
    .replaceAll(",", "")
    .match(/(?:\$\s*|\b)(\d{1,10}\.\d\d)\b|\$\s*(\d{1,10})\b|\b(\d{1,10}) dollars?\b/);
  const money =
    q.replaceAll(",", "").match(/\$\s*(\d{1,10}(?:\.\d{1,2})?)(?![\d.])/i)?.[1] ??
    amount?.[1] ??
    amount?.[2] ??
    amount?.[3];
  let category = Object.keys(categories).find((k) => categories[k].test(q.replace(/["“][^"”]+["”]/g, "")));
  const hint = (key: "merchant" | "ticker" | "account") =>
    model?.[key] && q.includes(model[key].toLowerCase()) ? model[key] : undefined;
  const code = positionSymbol(question, hint("ticker"));
  const candidate = hint("merchant");
  const rawName = merchant(question, candidate);
  const name =
    rawName &&
    !/^(?:yesterday|it|earlier|each|anything|everything|something|your|me|over|myself|recently|whole month|more|less|between|all|individual|both)$/i.test(
      rawName,
    )
      ? rawName
      : undefined;
  if (
    name &&
    (/\b(?:at|from|paid to) /i.test(q) || /["“]/.test(q)) &&
    category &&
    categories[category].test(name)
  )
    category = undefined;
  const avoidLosses =
    /\b(?:avoid(?:ing)?|skip(?:ping)?|exclud(?:e|ing)|without(?: buying)?)\b/.test(q) &&
    /\b(?:loss|losses|losers|harvest\w*|wash.sale\w*)\b/.test(q);
  let tool: FinanceTool;
  if (
    /^(?:(?:please|can you|could you|would you)\s+)*(?:buy|sell|trade|transfer|send|move|delete|edit|update|place an order|pay my|wire|withdraw)\b/.test(
      q,
    )
  )
    tool = "help";
  else if (/alerts?|what needs (?:my )?attention|what should i check|anything to review/.test(q))
    tool = "alerts";
  else if (
    scope === "finance" &&
    !period.start &&
    !/invest|portfolio|roth|shares?|stock|purchase|transact|charge|spent|spend|income|balance|net worth/.test(
      q,
    ) &&
    /(?:overall|big picture|all my finances|financial (?:health|outlook|check[ -]?up|picture|standing|situation)|doing financially|doing with (?:my )?money|summari[sz]e my finances)/.test(
      q,
    )
  )
    tool = "overall";
  else if (
    (scope === "portfolio" || /invest|portfolio|brokerage|roth|\bira\b|401\s?k/.test(q)) &&
    (/\b(?:returns?|performance|perform(?:ed|ing)?|dietz|rate of return)\b/.test(q) ||
      (/\b(?:deposits?|withdrawals?|contributions?|contributed)\b/.test(q) &&
        !money &&
        !/allocat|what if/.test(q)))
  )
    tool = "performance";
  else if (
    follow &&
    previous?.tool === "performance" &&
    /\b(?:roth|ira|brokerage|401k|portfolio|all accounts)\b/.test(q) &&
    !/holding|position|weight|allocat|tax|dividend|activit|trade|share|balance|loss|gain|basis/.test(q)
  )
    tool = "performance";
  else if (avoidLosses && (/allocat|contribut|invest|rebalanc/.test(q) || previous?.tool === "allocation"))
    tool = "allocation";
  else if (
    /wash[ -]?sale|wash[ -]?window|buy back|repurchas|buy .+ again|recent (?:taxable |stock |loss )?sales|sold (?:recently|at a loss)/.test(
      q,
    ) &&
    !/hypothetical|if i sell|planning to sell|could i sell/.test(q)
  )
    tool = "recentSales";
  else if (/\brealized\b|dividends?/.test(q)) tool = "activity";
  else if (
    /wash[ -]?(?:sale|window)|tax.loss|harvest|tax strateg|tax review|losing (lots|positions)|losses/.test(q)
  )
    tool = "losses";
  else if (
    /allocat|rebalanc|diversif|concentrat|exposure|weight|target mix|contribut|invest \$|add \$/.test(q)
  )
    tool = "allocation";
  else if (
    /unrealized|paper gain|cost basis|basis of|how (?:many|much) .* (?:do i own|shares)|share price/.test(
      q,
    ) ||
    (scope === "portfolio" && /\bworth\b/.test(q) && !q.includes("net worth"))
  )
    tool = "holdings";
  else if (/dividend|\brealized|trades|investment activity|bought shares|stock purchases/.test(q))
    tool = "activity";
  else if (
    /portfolio|\bstocks?\b|holdings?|position|brokerage|roth|\bira\b|gain|shares?|investments?|ticker/.test(q)
  )
    tool = "holdings";
  else if (/net worth|wealth/.test(q)) tool = "worth";
  else if (/budgets?|limit/.test(q)) tool = "budgets";
  else if (/subscription|recurring|bills?|due|minimum payment/.test(q)) tool = "bills";
  else if (/goals?|emergency fund/.test(q)) tool = "goals";
  else if (/balances?|how much (cash|debt)|owe|accounts? do i have/.test(q)) tool = "balances";
  else if (
    /purchase|charge|transactions?|paid to|bought|refund|\bfind\b|\bsearch\b|payment to/.test(q) ||
    time ||
    (money && !follow && scope === "finance")
  )
    tool = "transactions";
  else if (category && /compar|versus|vs\.? |change|increas|decreas/.test(q)) tool = "spending";
  else if (/income|earned|paycheck|coming in|make last/.test(q) && !/spen|sav(?:e|ing)|cash flow/.test(q))
    tool = "income";
  else if (
    /cash ?flow|how.*doing|summary|summarize|monthly report|monthly review|report for|overview|sav(e|ed|ing)|compare|left over|how did i do/.test(
      q,
    )
  )
    tool = "overview";
  else if (scope === "finance" && name && !category && !/top merchants?|where.*shop|which stores?/.test(q))
    tool = "transactions";
  else if (
    /spen[dt]|where.*money|expenses?|cost me|biggest categor|top merchant|where.*shop|which stores?/.test(
      q,
    ) ||
    category
  )
    tool = "spending";
  else if (scope === "portfolio" && code && (!follow || !portfolioTools.includes(previous!.tool)))
    tool = "holdings";
  else if (follow) tool = previous!.tool === "overall" && period.start ? "overview" : previous!.tool;
  else if (code && (scope === "portfolio" || model?.tool === "holdings")) tool = "holdings";
  else if (model) tool = model.tool;
  else tool = scope === "finance" && q.split(/\s+/).length < 4 ? "transactions" : "help";
  const meaningful = q;
  tool = selectTool(meaningful, scope, tool, model?.tool, follow ? previous : undefined);
  if (!allowed(tool, scope) || tool === "help") return { tool: "help" };
  const prior = follow && previous?.tool === tool ? previous : undefined;
  const plan: ChatPlan = { tool };
  const knownRange = period.start
    ? period
    : model?.start &&
        !/\b(?:all|any|every) (?:year|month|day)/.test(q) &&
        model.end &&
        /\b(days?|weeks?|months?|year|since|through|between|weekend|quarter|weekdays?|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(
          q,
        )
      ? { start: model.start, end: model.end }
      : prior?.start
        ? { start: prior.start, end: prior.end }
        : {};
  if (
    [
      "overview",
      "income",
      "spending",
      "transactions",
      "budgets",
      "activity",
      "performance",
      "worth",
      "bills",
    ].includes(tool)
  )
    Object.assign(plan, knownRange);
  if (tool === "transactions") {
    if (!plan.start && !plan.end && /how much.*spen[dt]/.test(q))
      Object.assign(plan, { start: day.slice(0, 7) + "-01", end: day });
    const replacement =
      follow &&
      !period.start &&
      !money &&
      !time &&
      !/those|them|that one|^same|^like before|^go back|^back to|^all amounts|^remove|^just (?:these|those)/.test(
        q,
      )
        ? merchant("at " + question.replace(/^(?:(?:what|how) about |and |only )/i, ""))
        : undefined;
    plan.term =
      (category && !/["“]/.test(question) ? undefined : (name ?? replacement)) ??
      prior?.term ??
      (!period.start &&
      !money &&
      !time &&
      !category &&
      !/transaction|charge|purchase|refund|payment|bought|on |last |this |what |which |how |show |tell |why |when |where |find |search /i.test(
        q,
      )
        ? question.trim()
        : undefined);
    plan.time = time ?? prior?.time;
    plan.amount = money ?? prior?.amount;
    plan.category = category ?? prior?.category;
    plan.purchasesOnly = /purchases?|charges?|spen[dt]|bought/.test(q) || prior?.purchasesOnly;
    if (
      !!prior &&
      /^(?:was there|any similar|same|similar|(?:what|which) (?:account|card))/.test(q) &&
      prior.term
    )
      plan.term = prior.term;
  }
  if (tool === "bills" && /this month/.test(q)) {
    // A due-date question includes the rest of the month. Spending reports
    // continue to stop at today.
    plan.start = day;
    plan.end = lastDay(monthOf(day));
  }
  if (tool === "bills" && /this week/.test(q)) {
    plan.start = day;
    plan.end = plusDays(day, 6 - ((new Date(day).getUTCDay() + 6) % 7));
  }
  if (tool === "activity")
    plan.activityType = /dividend/.test(q)
      ? "dividends"
      : /\brealized\b/.test(q)
        ? "realized"
        : prior?.activityType;
  if (tool === "spending" || tool === "budgets") plan.category = category ?? prior?.category;
  if (tool === "spending" && money) plan.amount = money;
  if (
    tool === "transactions" &&
    plan.focus !== "refunds" &&
    /\b(?:swiped|charged twice|duplicate|double charge|debit for)\b/.test(q)
  ) {
    plan.purchasesOnly = true;
    if (
      plan.term &&
      /card get swiped|card was swiped|my card|duplicate|double charge|\b(?:bucks|dollars)\b/i.test(plan.term)
    )
      delete plan.term;
    if (!plan.term && /\b(?:debit|charge) for \$/.test(q))
      plan.term = question.match(/\b(?:an?|my)\s+([a-z '&.-]+?)\s+(?:debit|charge)\s+for/i)?.[1];
  }
  if (
    ["income", "spending", "transactions", "overview"].includes(tool) &&
    /\b(?:on average|average|per month|each month|every month|monthly average)\b/.test(q)
  ) {
    plan.average = true;
    if (!period.start && !prior?.start) {
      plan.start = monthOf(day, -6) + "-01";
      plan.end = plusDays(monthOf(day) + "-01", -1);
    }
  } else if (prior?.average && !/total|sum|all together/.test(q)) plan.average = true;
  if (tool === "payoff") {
    plan.amount = money ?? prior?.amount;
    plan.extraPayment =
      /\b(?:extra|more|additional|on top)\b/.test(q) || !!(prior?.extraPayment && !/total|budget/.test(q));
    if (/credit card|cards?\b/.test(q)) plan.account = "credit";
    else if (/loans?\b/.test(q) && !/debt|cards?/.test(q)) plan.account = "loan";
    else if (prior?.account && !/all (?:my )?debts/.test(q)) plan.account = prior.account;
  }
  if (
    tool === "capacity" &&
    /\b(?:afford|purchase|one.off|one.time|buying|buy)\b/.test(q) &&
    !/invest|contribut|stocks?/.test(q)
  )
    plan.oneOff = true;
  if (tool === "allocation" || tool === "optimize" || tool === "capacity") {
    const lastAllocation = previous?.tool === "allocation" ? previous : undefined;
    plan.amount = money ?? prior?.amount ?? (avoidLosses ? lastAllocation?.amount : undefined);
    if (avoidLosses || (prior?.avoidLosses && !/include (?:all|every)|clear (?:exclusions|filters)/.test(q)))
      plan.avoidLosses = true;
  }
  if (portfolioTools.includes(tool)) {
    plan.term = code ?? (tool === "allocation" && money ? undefined : prior?.term);
    if (tool === "taxScenario" && !plan.term) {
      const name = q.match(
        /\b(?:sell|sold|selling|sale of) (?:all (?:of )?|half (?:of )?)?(?:my )?(?:[\d.$%]+ (?:shares? )?(?:of )?)?([a-z][a-z0-9.-]{1,9})\b/i,
      )?.[1];
      if (
        name &&
        !/^(?:a|my|of|shares?|at|some|for|the|it|this|them|that|part|entire|full|one|few|rest|half|all|now|today)$/i.test(
          name,
        )
      )
        plan.term = name.toUpperCase();
    }
  }
  if (tool === "allocation" || tool === "optimize") {
    const excluded = question.match(
      /\b(?:skip(?:ping)?|except|avoid(?:ing)?|exclude|excluding|without(?: buying)?)\s+((?:\$?[a-z][a-z0-9.-]{0,9}(?:(?:,?\s+and\s+|,\s*|\s+or\s+)|[?!.]*$)){1,12})/i,
    )?.[1];
    const symbols = excluded
      ?.replace(/[?.!]+$/, "")
      .split(/(?:,?\s+and\s+|,\s*|\s+or\s+)/i)
      .map((x) => x.replace(/^\$/, "").toUpperCase())
      .filter(
        (x) =>
          x && !["TAX", "LOSS", "LOSSES", "LOSERS", "TICKERS", "ANY", "ALL", "SALES", "STOCKS"].includes(x),
      );
    if (symbols?.length && !plan.avoidLosses) {
      plan.exclude = [...new Set(symbols)];
      if (plan.term && symbols.includes(plan.term)) delete plan.term;
    } else if (prior?.exclude && !/include (?:all|every)|clear (?:exclusions|filters)/.test(q))
      plan.exclude = prior.exclude;
  }
  if (
    [
      "transactions",
      "balances",
      "spending",
      "holdings",
      "activity",
      "performance",
      "allocation",
      "growth",
      "taxScenario",
      "stress",
    ].includes(tool)
  ) {
    const account = hint("account");
    const explicit =
      account &&
      /\b(?:card|bank|account|visa|amex|mastercard|fidelity|schwab|chase)\b/.test(q) &&
      account.toUpperCase() !== plan.term?.toUpperCase() &&
      !/^(?:account|bank|card)$/i.test(account)
        ? account
        : undefined;
    plan.account = /\ball (?:my )?(?:investment )?accounts\b/.test(q)
      ? undefined
      : q.includes("roth")
        ? "roth"
        : /retirement account|my (?:traditional )?ira\b/.test(q)
          ? "retirement"
          : q.includes("brokerage") || /\btaxable (?:account|one|investments?|portfolio)\b/.test(q)
            ? "brokerage"
            : q.includes("checking")
              ? "checking"
              : /savings(?: account)?\b/.test(q) && tool === "balances"
                ? "savings"
                : (explicit ?? prior?.account);
  }
  enrich(plan, question, prior);
  if (["groceries", "dining", "biggest"].includes(plan.focus ?? "") && !plan.start) {
    plan.start = day.slice(0, 7) + "-01";
    plan.end = day;
  }
  if (
    plan.tool === "transactions" &&
    plan.term &&
    /^(?:october|september|december|november|january|february|march|april|may|june|july|august|everything|that|there|that one|the same|last month|the month before|it|that day|those|this one)$/i.test(
      plan.term,
    )
  )
    plan.term = prior?.term;
  if (invalidPeriod(plan)) return { tool: "help", clarify: "date" };
  return planSchema.safeParse(plan).data ?? { tool: "help" };
}
@Injectable()
export class Planner {
  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly trialModel?: TrialModel,
  ) {}
  get model(): ModelOptions | undefined {
    if (this.config.get("FIN_LOCAL_TRIAL")) return this.trialModel?.options;
    const name = this.config.get<string>("OLLAMA_MODEL");
    return name ? { name, port: this.config.get<number>("OLLAMA_PORT") ?? 11434 } : undefined;
  }
  get managed() {
    return !!this.config.get("FIN_LOCAL_DIR") && this.model?.port === 11731;
  }
  async route(question: string, scope: ChatScope, previous?: ChatPlan, cloud?: FrontierTurn) {
    const model = this.model,
      day = today();
    if (previous && !allowed(previous.tool, scope)) previous = undefined;
    const baseline = interpret(question, scope, previous, day);
    if (blocked(question, scope) || baseline.explain || baseline.tool === "monthlyClose" || (baseline.tool === "help" && baseline.clarify)) {
      return { plan: baseline, engine: "Built-in", also: [] };
    }
    if (cloud?.model) {
      const proposal = await cloud.plan(question, scope, previous);
      if (proposal) {
        try {
          const plan = interpret(question, scope, previous, day, proposal);
          const parts = proposal.parts.map((p) => ({
            q: p.phrase,
            plan: interpret(p.phrase, scope, previous, day, { ...p, also: [] }),
          }));
          return {
            plan,
            engine: frontierModels[cloud.model].name,
            also: proposal.also,
            parts,
          };
        } catch {
          cloud.receipt.error = "format";
        }
      }
    }
    if (model) {
      try {
        const result = await structured(model, proposalSchema, modelMessages(question, scope, day, previous));
        if (
          !z.iso.date().safeParse(result.start).success ||
          !z.iso.date().safeParse(result.end).success ||
          result.start > result.end ||
          result.start < "1900-01-01"
        ) {
          result.start = result.end = "";
        }
        const plan = interpret(question, scope, previous, day, result);
        return {
          plan,
          engine: model.name,
          also: result.also.filter((t) => allowed(t, scope) && t !== plan.tool && t !== "help"),
        };
      } catch {
        // Never log an inference payload, a question or a previous filter.
      }
    }
    return {
      plan: baseline,
      engine: model ? "Built-in · model unavailable" : "Built-in",
      also: [] as FinanceTool[],
    };
  }
}
