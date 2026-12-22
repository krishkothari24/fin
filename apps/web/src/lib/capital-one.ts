// US Capital One cards. Read named columns on the original English statement.
// Units here are integer cents of card debt (positive charge, negative credit).
import { parse } from "csv-parse/browser/esm/sync";
import { column, linesOf, StatementError, type Line, type StatementText } from "./statement-pdf.ts";

type Posting = { date: string; purchase: string; cents: number; name: string; category: string };
type Cycle = {
  suffix: string;
  start: string;
  end: string;
  opening: number;
  closing: number;
  entries: Posting[];
};
function requireThat(
  ok: unknown,
  message = "Unrecognized Capital One card layout. Use the original statement or a CSV.",
): asserts ok {
  if (!ok) throw new StatementError(message);
}
const mismatch = "Capital One totals don’t match the statement. Check the source or use a CSV.";
const wrongCard = "The card endings don’t match. Choose files for this Capital One card only.";
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const days = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 86400000;
function iso(year: number, month: number, day: number) {
  const d = new Date(Date.UTC(year, month - 1, day));
  requireThat(
    year >= 2000 &&
      year < 2100 &&
      d.getUTCFullYear() === year &&
      d.getUTCMonth() === month - 1 &&
      d.getUTCDate() === day,
    "Check the dates on the card statement.",
  );
  return d.toISOString().slice(0, 10);
}
function bankDate(input: string, through?: string) {
  const match = /^([A-Z][a-z]{2})\s+(\d{1,2})(?:,\s*(20\d{2}))?$/.exec(input);
  requireThat(match && !!through !== !!match[3]);
  const month = months.indexOf(match[1]) + 1;
  const day = Number(match[2]);
  if (!through) return iso(Number(match[3]), month, day);
  const prior = month * 100 + day > Number(through.slice(5).replace("-", ""));
  return iso(Number(through.slice(0, 4)) - Number(prior), month, day);
}
function value(text: string) {
  const match = /^([-+]?)\$?(\d+|\d{1,3}(?:,\d{3})+)\.(\d{2})$/.exec(
    text.replace(/[\s=]/g, "").replace(/−/g, "-"),
  );
  requireThat(match, "Check the dollar columns on the original card statement.");
  const cents = Number(match[2].replaceAll(",", "") + match[3]);
  requireThat(Number.isSafeInteger(cents) && cents < 1e15);
  return match[1] === "-" ? -cents : cents;
}
function printed(line: Line) {
  requireThat(line.cells.some((c) => Math.abs(c.right - 587) <= 4));
  return value(column(line, 478, 605));
}
function summary(lines: Line[]) {
  requireThat(lines.some((l) => l.y < 105 && /^Account Summary$/i.test(column(l, 310, 500))));
  const read = (label: string) => {
    const matched = lines.filter((l) => l.y < 260 && column(l, 310, 460) === label);
    requireThat(matched.length === 1);
    return printed(matched[0]);
  };
  const opening = read("Previous Balance"),
    closing = read("New Balance");
  const payments = read("Payments"),
    credits = read("Other Credits"),
    purchases = read("Transactions"),
    cash = read("Cash Advances"),
    fees = read("Fees Charged"),
    interest = read("Interest Charged");
  requireThat(
    payments <= 0 &&
      credits <= 0 &&
      purchases >= 0 &&
      cash >= 0 &&
      opening + payments + credits + purchases + cash + fees + interest === closing,
    mismatch,
  );
  requireThat(interest === 0, "This statement has undated interest. Use the card CSV for posted activity.");
  return { opening, closing, credit: payments + credits, charge: purchases + cash, fee: fees };
}

function header(page: StatementText[]) {
  const top = page
    .filter((c) => c.x > 295 && c.y < 60)
    .map((c) => c.text)
    .join(" ");
  const suffix = /ending in\s+(\d{4})\b/i.exec(top)?.[1];
  const cycle =
    /([A-Z][a-z]{2} \d{1,2}, 20\d{2})\s*[-–]\s*([A-Z][a-z]{2} \d{1,2}, 20\d{2})\s*\|?\s*(\d{1,2}) days in Billing Cycle/i.exec(
      top,
    );
  requireThat(suffix && cycle);
  const start = bankDate(cycle[1]),
    end = bankDate(cycle[2]);
  const length = days(start, end) + 1;
  requireThat(length >= 1 && length <= 46 && length === Number(cycle[3]), "Check the billing cycle dates.");
  return { suffix, start, end };
}
function clean(text: string) {
  const name = text
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\d{5,}/g, "••••")
    .replace(/\s+/g, " ")
    .trim();
  requireThat(name.length && name.length <= 240, "Check the description on each transaction.");
  return name;
}
export function parseCapitalOneStatement(pages: StatementText[][], expected?: string): Cycle {
  requireThat(pages.length && linesOf(pages[0]).some((l) => /\bCapital\s*One\b/i.test(column(l, 0, 612))));
  const { suffix, start, end } = header(pages[0]);
  requireThat(!expected || expected === suffix, wrongCard);
  const totals = summary(linesOf(pages[0]));
  const sums = { credit: 0, charge: 0, fee: 0 };
  let section: keyof typeof sums | undefined;
  let checkedFees = false,
    checkedTransactions = false;
  const entries: Posting[] = [];
  for (const page of pages.slice(1)) {
    if (!page.some((c) => c.y < 94 && /^Transactions(?: \(Continued\))?$/i.test(c.text))) continue;
    const other = header(page);
    requireThat(other.suffix === suffix && other.start === start && other.end === end, wrongCard);
    let table = false;
    for (const line of linesOf(page)) {
      const left = column(line, 32, 478);
      const card = /#(\d{4}):\s*(Payments, Credits and Adjustments|Transactions|Total Transactions)$/i.exec(
        left,
      );
      if (card) {
        requireThat(card[1] === suffix, wrongCard);
        section = /^Payments/i.test(card[2]) ? "credit" : /^Total/i.test(card[2]) ? undefined : "charge";
        table = false;
        continue;
      }
      if (column(line, 245, 380) === "Fees") {
        section = "fee";
        table = false;
        continue;
      }
      if (left === "Total Transactions for This Period") {
        requireThat(!checkedTransactions && printed(line) === totals.charge, mismatch);
        checkedTransactions = true;
        section = undefined;
        table = false;
        continue;
      }
      if (left === "Total Fees for This Period") {
        requireThat(!checkedFees && printed(line) === totals.fee, mismatch);
        checkedFees = true;
        section = undefined;
        table = false;
        continue;
      }
      const date = column(line, 34, 92);
      if (date === "Trans Date") {
        requireThat(
          column(line, 94, 154) === "Post Date" &&
            column(line, 155, 425) === "Description" &&
            column(line, 500, 605) === "Amount",
        );
        table = true;
        continue;
      }
      if (!/^[A-Z][a-z]{2} \d{1,2}$/.test(date)) continue;
      requireThat(section && table);
      const posted = bankDate(column(line, 94, 154), end);
      const purchase = bankDate(date, posted);
      requireThat(
        posted >= start && posted <= end && days(purchase, posted) <= 180,
        "Check the transaction and posting dates.",
      );
      const cents = printed(line);
      requireThat(cents !== 0 && (section === "fee" || (section === "credit") === cents < 0), mismatch);
      sums[section] += cents;
      const name = clean(column(line, 155, 478));
      const category =
        section === "fee"
          ? "BANK_FEES"
          : section === "credit" &&
              /\b(?:capital one|capitalone)\b.*\b(?:payment|pymt|autopay)\b/i.test(name) &&
              !/reversal|reversed|refund|return|reward/i.test(name)
            ? "CREDIT_CARD_PAYMENT"
            : "";
      entries.push({ date: posted, purchase, cents, name, category });
    }
  }
  requireThat(
    checkedFees &&
      checkedTransactions &&
      sums.charge === totals.charge &&
      sums.credit === totals.credit &&
      sums.fee === totals.fee,
    mismatch,
  );
  return { suffix, start, end, opening: totals.opening, closing: totals.closing, entries };
}

function csvDate(raw: string) {
  const ymd = /^(20\d\d)-(\d\d)-(\d\d)$/.exec(raw);
  if (ymd) return iso(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(20\d\d)$/.exec(raw);
  requireThat(mdy, "Use the transaction and posting dates from the original CSV.");
  return iso(Number(mdy[3]), Number(mdy[1]), Number(mdy[2]));
}

// Unambiguous issuer categories only. "Payment/Credit" includes refunds
// and rewards, so it must never by itself exclude a posting from spending.
const categories = new Map([
  ["airfare", "TRAVEL"],
  ["carrental", "TRAVEL"],
  ["lodging", "TRAVEL"],
  ["othertravel", "TRAVEL"],
  ["gasautomotive", "TRANSPORTATION"],
  ["healthcare", "MEDICAL"],
  ["grocery", "FOOD_AND_DRINK"],
  ["feeinterestcharge", "BANK_FEES"],
  ["otherservices", "GENERAL_SERVICES"],
  ["professionalservices", "GENERAL_SERVICES"],
  ["phonecable", "RENT_AND_UTILITIES"],
  ["mobilephone", "RENT_AND_UTILITIES"],
  ["otherutilities", "RENT_AND_UTILITIES"],
]);
export function parseCapitalOneCsv(csv: string, expected?: string) {
  const bad =
    "Use an unedited Capital One CSV with transaction date, posting date, card, description, category, debit and credit columns.";
  requireThat(new TextEncoder().encode(csv).length <= 1_500_000, bad);
  let rows: string[][];
  try {
    rows = parse(csv, { bom: true, trim: true, skip_empty_lines: true, max_record_size: 16000 });
  } catch {
    throw new StatementError(bad);
  }
  const header = rows.shift()?.map((h) =>
    h
      .toLowerCase()
      .replace(/[^a-z]/g, "")
      .replace(/^postdate$/, "posteddate"),
  );
  requireThat(
    header &&
      rows.length > 0 &&
      rows.length <= 5000 &&
      new Set(header).size === header.length &&
      header.length === 7 &&
      ["transactiondate", "posteddate", "cardno", "description", "category", "debit", "credit"].every((h) =>
        header.includes(h),
      ),
    bad,
  );
  let suffix = expected;
  const entries = rows.map((row) => {
    const get = (h: string) => row[header.indexOf(h)].trim();
    const end = /^(?:[xX*•\s]*)(\d{4})$/.exec(get("cardno"))?.[1];
    requireThat(end && (!suffix || suffix === end), wrongCard);
    suffix = end;
    const date = csvDate(get("posteddate")),
      purchase = csvDate(get("transactiondate"));
    const debit = get("debit"),
      credit = get("credit");
    requireThat(purchase <= date && !!debit !== !!credit, bad);
    const amount = value(debit || credit);
    requireThat(amount > 0, bad);
    const name = clean(get("description"));
    const category = get("category") ? clean(get("category")) : "";
    return {
      date,
      purchase,
      cents: debit ? amount : -amount,
      name,
      category: categories.get(category.toLowerCase().replace(/[^a-z]/g, "")) ?? category,
    };
  });
  requireThat(suffix, wrongCard);
  return { suffix, entries };
}

const postingKey = (p: Posting) => [p.purchase, p.date, p.cents].join("|");
const quote = (text: string) => '"' + text.replaceAll('"', '""') + '"';
const dollars = (cents: number) => (cents / 100).toFixed(2);
const txHeader = "Transaction Date,Posted Date,Description,Category,Debit,Credit";
const conflict =
  "The CSV and PDF disagree on a posting date, amount or number of transactions. Check the card and export, or preview the PDFs separately.";

/** A statement is complete for its billing cycle. An export can cover part of
 * that cycle or extend beyond it. Match occurrences, never just distinct
 * amounts. For ambiguous merchants keep the PDF descriptions as a group. */
export function combineCapitalOne(cycles: Cycle[], csv?: string, balances = false) {
  const ordered = cycles.slice().sort((a, b) => a.start.localeCompare(b.start));
  requireThat(ordered.length && ordered.length <= 26 && (!balances || csv === undefined));
  const suffix = ordered[0].suffix;
  let gaps = 0;
  for (const [i, cycle] of ordered.entries()) {
    requireThat(cycle.suffix === suffix, wrongCard);
    if (!i) continue;
    const previous = ordered[i - 1];
    const distance = days(previous.end, cycle.start);
    requireThat(distance > 0, "Two statements overlap. Choose each billing cycle once.");
    if (distance === 1)
      requireThat(
        previous.closing === cycle.opening,
        "Consecutive statements have different closing and opening balances.",
      );
    else gaps++;
  }
  const postings = ordered.flatMap((c) => c.entries);
  const exported = csv === undefined ? [] : parseCapitalOneCsv(csv, suffix).entries;
  const buckets = new Map<string, { printed: Posting[]; downloaded: Posting[] }>();
  for (const p of postings) {
    const k = postingKey(p);
    if (!buckets.has(k)) buckets.set(k, { printed: [], downloaded: [] });
    buckets.get(k)!.printed.push(p);
  }
  const output: Posting[] = [];
  for (const p of exported) {
    if (!ordered.some((c) => c.start <= p.date && p.date <= c.end)) {
      output.push(p);
      continue;
    }
    const bucket = buckets.get(postingKey(p));
    requireThat(bucket && bucket.downloaded.length < bucket.printed.length, conflict);
    bucket.downloaded.push(p);
  }
  const csvOnly = output.length;
  const matched = exported.length - csvOnly;
  for (const { printed, downloaded } of buckets.values()) {
    if (printed.length === 1 && downloaded.length === 1) {
      const row = downloaded[0];
      output.push({ ...row, category: printed[0].category || row.category });
    } else if (printed.length === downloaded.length && !printed.some((r) => r.category)) {
      // The full group agrees on dates, direction, value and multiplicity.
      output.push(...downloaded);
    } else output.push(...printed);
  }
  requireThat(output.length === postings.length + csvOnly, conflict);
  const lines = balances
    ? ["Date,Balance", ...ordered.map((c) => c.end + "," + dollars(c.closing))]
    : [
        txHeader,
        ...output
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((p) =>
            [
              p.purchase,
              p.date,
              quote(p.name),
              quote(p.category),
              p.cents > 0 ? dollars(p.cents) : "",
              p.cents < 0 ? dollars(-p.cents) : "",
            ].join(","),
          ),
      ];
  const content = lines.join("\n");
  requireThat(
    lines.length <= 5001 && new TextEncoder().encode(content).length <= 1_500_000,
    "Choose fewer files. Fin accepts up to 5,000 rows and 1.5 MB of extracted data.",
  );
  return {
    csv: content,
    count: lines.length - 1,
    suffix,
    pending: 0,
    pdf: {
      files: ordered.length,
      start: ordered[0].start,
      end: ordered.at(-1)!.end,
      gaps,
      cardStatements: balances
        ? undefined
        : ordered.map(({ start, end, opening, closing, entries }) => ({
            start,
            end,
            opening,
            closing,
            entries: entries.length,
          })),
      sourceCounts: csv === undefined ? undefined : { matched, pdfOnly: postings.length - matched, csvOnly },
    },
  };
}
