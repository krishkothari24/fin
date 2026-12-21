import type { ChatPlan } from "@fin/shared";

// Normalize quantities only next to units. Merchant strings, years and symbols
// are never taken from model-generated numbers.
const units: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const word = "(?:" + Object.keys(units).join("|") + ")";
const quantity = new RegExp(
  "\\b(" +
    word +
    "(?:[ -](?:hundred|thousand|" +
    word +
    ")){0,4})[ -]+(?=shares?\\b|months?\\b|years?\\b|weeks?\\b|days?\\b|percent\\b|dollars?\\b|bucks\\b)",
  "g",
);
export function quantities(text: string) {
  return text
    .toLowerCase()
    .replace(/["“][^"”]*["”]/g, " merchant ")
    .replace(/(?<=\d),(?=\d{3}\b)/g, "")
    .replace(quantity, (phrase, words: string) => {
      let n = 0,
        large = 0,
        last = 0;
      for (const t of words.split(/[ -]/)) {
        if (t === "hundred" && n > 0 && n < 10) n *= 100;
        else if (t === "thousand" && n > 0 && !large) {
          large = n * 1000;
          n = 0;
        } else if (units[t] !== undefined && (!last || (last >= 20 && last % 10 === 0 && units[t] < 10)))
          n += units[t];
        else return phrase;
        last = units[t] ?? 0;
      }
      return String(large + n) + " ";
    })
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:bucks|dollars?)\b/g, (_, n: string) => "$" + n)
    .replace(/\b(\d+(?:\.\d+)?)\s*percent\b/g, "$1%")
    .replace(/\b(?:a|one) decade\b/g, "10 years")
    .replace(/\$(\d+(?:\.\d{1,3})?)k\b/g, (_, n: string) => "$" + Math.round(Number(n) * 1000));
}

export function saleParameters(p: ChatPlan, q: string, prior?: ChatPlan) {
  const percent =
    q.match(
      /(?:sell(?:ing)?|sold|disposing of|sale of|what about|how about|just)\s+(\d+(?:\.\d+)?)\s*%(?!\s*(?:tax|rate))/,
    ) ?? q.match(/\b(\d+(?:\.\d+)?)\s*%\s+of\s/);
  const half = /(?:sell(?:ing)?|sold|sale of|what about|how about|just) half\b/.test(q);
  const all = /\b(?:all|everything|entire|whole|full position|every share)\b/.test(q);
  const shares =
    q.match(/\b(\d{1,10}(?:\.\d{1,6})?)\s*shares?\b/)?.[1] ??
    q.match(/\b(?:sell|sold|selling|sale of)\s+(\d{1,10}(?:\.\d{1,6})?)\b(?!\s*%|\.\d)/)?.[1] ??
    q.match(/^(?:how about|what about|instead|just)\s+(\d{1,10}(?:\.\d{1,6})?)\s*(?:instead)?[?.!]*$/)?.[1];
  const dollars = [...q.matchAll(/\$\s*(\d{1,10}(?:\.\d{1,2})?)(?![\d.])/g)].map((m) => m[1]);
  const rates = [...(percent ? q.replace(percent[0], " ") : q).matchAll(/(-?\d+(?:\.\d+)?)\s*%/g)].map(
    (m) => +m[1],
  );
  if (rates.length > 1 || rates.some((r) => r < 0 || r > 100)) p.clarify = "rates";
  else p.rate = rates[0] ?? prior?.rate;
  // A dollar target is distinct from a target share price. Refuse mixed units
  // and ambiguous instructions instead of quietly modeling the entire holding.
  if (
    dollars.length > 1 ||
    /\bat\s*\$|per share|price (?:of|is|hits)|\$\s*-|-\s*\$|(?:sell|sold|of)\s+-\d|(?:sell|sold) (?:a |one )?(?:quarter|third)|\d\s*\/\s*\d/.test(
      q,
    ) ||
    [!!shares, !!dollars.length, !!percent || half, all].filter(Boolean).length > 1
  ) {
    p.clarify = "sale";
    return;
  }
  if (percent || half) {
    const value = half ? 50 : Number(percent![1]);
    if (value <= 0 || value > 100) p.clarify = "sale";
    else p.salePercent = value;
  } else if (shares) p.shares = shares;
  else if (dollars.length) p.amount = dollars[0];
  else if (all) p.saleAll = true;
  else if (prior && !/\b(?:some|part|portion|few|some of)\b/.test(q)) {
    p.shares = prior.shares;
    p.amount = prior.amount;
    p.salePercent = prior.salePercent;
    p.saleAll = prior.saleAll;
  }
}

export function scenarioParameters(p: ChatPlan, q: string, prior?: ChatPlan) {
  if (p.tool === "taxScenario") {
    saleParameters(p, q, prior);
    return;
  }
  const period = q.match(/\b(\d{1,4})\s*[- ]?(years?|yrs?|months?|mos?)\b/);
  if (["growth", "forecast"].includes(p.tool)) {
    if (period) p.months = +period[1] * (period[2].startsWith("y") ? 12 : 1);
    else if (/(?:one |a |next )year\b/.test(q)) p.months = 12;
    else if (prior?.months) p.months = prior.months;
    if (p.months !== undefined && (p.months > 600 || p.months <= 0)) {
      delete p.months;
      p.clarify = "scenario";
    }
  }
  const rates = [...q.matchAll(/(-?\d+(?:\.\d+)?)\s*%/g)].map((m) => +m[1]);
  if (p.tool === "growth" || p.tool === "stress") {
    if (rates.length > 1 || rates.some((v) => Math.abs(v) > 100)) p.clarify = "rates";
    else if (rates.length) p.rate = p.tool === "stress" ? Math.abs(rates[0]) : rates[0];
    else if (prior?.rate !== undefined) p.rate = prior.rate;
  }
  const dollars = [...q.matchAll(/\$\s*(\d{1,10}(?:\.\d{1,2})?)(?![\d.])/g)];
  if (p.tool === "growth" || p.tool === "forecast") {
    if (
      /-\s*\$|\$\s*-|\$\s*\d+(?:\.\d+)?\s*(?:a|each|per|every)\s*(?:day|week|year)|\b(?:daily|weekly|biweekly|annually)\s+(?:contribution|deposit|saving)/.test(
        q,
      ) ||
      dollars.length > 2
    )
      p.clarify = "scenario";
    if (p.tool === "forecast" && rates.length) p.clarify = "rates";
    const starting = dollars.find((d) => {
      const before = q.slice(0, d.index).trimEnd(),
        after = q.slice(d.index! + d[0].length);
      return (
        /(?:start(?:ing)? (?:with|from|at)|initial(?: (?:amount|balance))?(?: of)?|lump.sum(?: of)?|from|already have)$/.test(
          before,
        ) || /^\s*(?:today|once\b|one.time|lump.sum|initial)/.test(after)
      );
    });
    const other = dollars.filter((d) => d !== starting);
    if (other.length > 1) p.clarify = "scenario";
    p.initial = starting?.[1] ?? prior?.initial;
    const amount = other[0]?.[1];
    const increase =
      /(?:spend(?:ing)?|spent) (?:an? )?(?:extra|additional|more)|increase (?:my )?(?:expenses|spending)|\$\s*\d+(?:\.\d+)? more (?:on|in) /.test(
        q,
      );
    const decrease =
      /cut|reduce|less|lower|trim|save (?:an? )?(?:extra|additional)|more (?:each|per|a )/.test(q);
    const reuse =
      prior &&
      /^(?:(?:and|instead) )?(?:what|how) about/.test(q) &&
      !/deposit|save|contribut|invest|cut|extra|spend/.test(q);
    if (p.tool === "forecast" && amount && (increase || (reuse && prior.extraSpending)))
      p.extraSpending = amount;
    else if (p.tool === "forecast" && amount && (decrease || (reuse && prior.reduction)))
      p.reduction = amount;
    else if (amount) p.payment = amount;
    else if (prior) {
      p.payment = prior.payment;
      p.extraSpending = prior.extraSpending;
      p.reduction = prior.reduction;
    }
    if (/without (?:any )?(?:contributions|deposits)|no (?:more |new )?(?:contributions|deposits)/.test(q))
      p.payment = "0";
  }
  if (p.tool === "capacity") {
    const reserve = q.match(
      /(\d{1,2}(?:\.\d+)?)\s*[- ]?months?(?: of)?\s*(?:cash|expenses|emergency|reserve|buffer|cushion|savings|spending|living)/,
    );
    if (reserve && +reserve[1] <= 36) p.reserve = +reserve[1];
    else if (reserve) p.clarify = "scenario";
    else if (prior?.reserve !== undefined) p.reserve = prior.reserve;
  }
}
