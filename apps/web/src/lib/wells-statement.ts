import { StatementError, column, linesOf, type Line, type StatementText } from "./statement-pdf.ts";

// Text positions on the US Letter, English Wells Fargo deposit statement.
// Never guess a column from the sign or the order in the PDF text stream.
type Entry = { date: string; name: string; cents: number };
type Period = {
  account: string;
  subtype?: "checking" | "savings";
  start: string;
  end: string;
  opening: number;
  closing: number;
  entries: Entry[];
};

function reject(message = "Unrecognized Wells Fargo statement layout. Try a bank CSV or QFX export."): never {
  throw new StatementError(message);
}
function verify(ok: boolean) {
  if (!ok) reject("Statement totals or daily balances don’t match. Check the original PDF or use CSV.");
}
const monthNames =
  "January February March April May June July August September October November December".split(" ");
function iso(year: number, month: number, day: number) {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) reject();
  return d.toISOString().slice(0, 10);
}
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;

// Each row omits the year. Work backwards from the printed statement date,
// including statements which cover both December and January.
function dateThrough(value: string, end: string) {
  const match = /^(\d{1,2})\/(\d{1,2})$/.exec(value);
  if (!match) reject();
  const month = Number(match[1]),
    day = Number(match[2]);
  const previousYear = month * 100 + day > Number(end.slice(5).replace("-", ""));
  const date = iso(Number(end.slice(0, 4)) - Number(previousYear), month, day);
  if (days(date, end) > 45) reject();
  return date;
}

function cents(value: string) {
  const match = /^(-?)\$?(\d+|\d{1,3}(?:,\d{3})+)\.(\d\d)$/.exec(value.replace(/\s+/g, ""));
  if (!match) reject();
  const n = Number(match[2].replaceAll(",", "") + match[3]);
  if (!Number.isSafeInteger(n) || n >= 1e15) reject();
  return match[1] ? -n : n;
}
function amountAt(line: Line, right: number) {
  const values = line.cells.filter((c) => Math.abs(c.right - right) <= 5);
  if (values.length > 1) reject();
  return values.length ? cents(values[0].text) : undefined;
}
function summary(lines: Line[], index: number, stamp: string) {
  const part = lines
    .slice(index + 1, index + 14)
    .filter((l) => l.y > lines[index].y && l.y < lines[index].y + 76);
  function read(label: RegExp) {
    const line = part.find((l) => label.test(column(l, 32, 235)));
    if (!line) reject();
    const value = column(line, 235, 340);
    if (!value || !line.cells.some((c) => Math.abs(c.right - 327) <= 5)) reject();
    return { label: column(line, 32, 235), value: cents(value) };
  }
  const from = read(/^Beginning balance on /i),
    to = read(/^Ending balance on /i);
  const end = dateThrough(to.label.split(" ").at(-1)!, stamp);
  const start = dateThrough(from.label.split(" ").at(-1)!, end);
  const deposits = read(/^Deposits\s*\/\s*Additions$/i).value;
  const withdrawals = Math.abs(read(/^Withdrawals\s*\/\s*Subtractions$/i).value);
  verify(deposits >= 0 && from.value + deposits - withdrawals === to.value);
  return {
    start,
    end,
    opening: from.value,
    closing: to.value,
    deposits,
    withdrawals,
  };
}

// The table without a check-number column starts the description much
// farther left. Its withdrawals heading wraps in the middle of a word.
const checking = { description: 146, additions: 434, subtractions: 503, balance: 566 };
const savings = { description: 96, additions: 428, subtractions: 498, balance: 563 };
function tableColumns(line: Line, above?: Line) {
  const aligned = (label: RegExp, right: number) =>
    line.cells.some((c) => label.test(c.text) && Math.abs(c.right - right) <= 4);
  if (/^Description$/i.test(column(line, 146, 380))) {
    if (!aligned(/^Additions$/i, checking.additions) || !aligned(/^Subtractions$/i, checking.subtractions))
      reject();
    return checking;
  }
  if (
    !above ||
    line.y - above.y < 6 ||
    line.y - above.y > 15 ||
    !/^Description$/i.test(column(line, 96, 146)) ||
    !aligned(/^Additions$/i, savings.additions) ||
    !aligned(/^(?:ctions|Subtractions)$/i, savings.subtractions) ||
    !aligned(/^balance$/i, savings.balance) ||
    !/^Withdrawals\/Subtractions$/i.test(column(above, 430, 510) + column(line, 430, 510))
  )
    reject();
  return savings;
}

function readRows(lines: Line[], period: ReturnType<typeof summary>) {
  const entries: Entry[] = [];
  let columns: typeof checking | undefined;
  let deposits = 0,
    withdrawals = 0,
    running = period.opening,
    done = false;
  for (const [index, line] of lines.entries()) {
    const first = column(line, 30, 96);
    if (/^Transaction history/i.test(first)) {
      // A statement can put just a continuation heading and footnotes
      // on the page after the totals. A second table is still invalid.
      if (done && !/^Transaction history \(continued\)$/i.test(first)) reject();
      columns = undefined;
      continue;
    }
    if (/^Date$/i.test(first) && line.cells.some((c) => /^Description$/i.test(c.text))) {
      if (done) reject();
      columns = tableColumns(line, lines[index - 1]);
      continue;
    }
    if (!columns) continue;
    if (/^Totals$/i.test(first)) {
      verify(
        amountAt(line, columns.additions) === deposits &&
          amountAt(line, columns.subtractions) === withdrawals,
      );
      columns = undefined;
      done = true;
      continue;
    }
    if (!/^\d{1,2}\/\d{1,2}$/.test(first)) continue;
    const date = dateThrough(first, period.end);
    if (date < (entries.at(-1)?.date ?? period.start)) reject();
    const credit = amountAt(line, columns.additions),
      debit = amountAt(line, columns.subtractions);
    if ((credit === undefined) === (debit === undefined)) reject();
    const movement = credit ?? debit!;
    if (movement <= 0) reject();
    deposits += credit ?? 0;
    withdrawals += debit ?? 0;
    running += (credit ?? 0) - (debit ?? 0);
    const daily = amountAt(line, columns.balance);
    if (daily !== undefined) verify(running === daily);
    // Keep only the first description line. Continuations often contain
    // payment references, names and account numbers.
    const name = column(line, columns.description, 365)
      .replace(/\d{5,}/g, "••••")
      .replace(/\s+/g, " ");
    if (!name || name.length > 240) reject();
    entries.push({
      date,
      name,
      cents: credit === undefined ? -movement : movement,
    });
  }
  verify(
    (done || (!columns && !period.deposits && !period.withdrawals)) &&
      deposits === period.deposits &&
      withdrawals === period.withdrawals &&
      running === period.closing,
  );
  return entries;
}

function documentSections(pages: StatementText[][]) {
  if (!pages.some((page) => page.some((c) => /\bWells Fargo\b/i.test(c.text)))) reject();
  const dates = new Set<string>();
  const sections: { start: number; account: string; subtype: Period["subtype"] }[] = [];
  const lines: Line[] = [];
  for (const page of pages) {
    const pageLines = linesOf(page);
    for (const [i, line] of pageLines.entries()) {
      if (line.y < 85) {
        const header = /^([A-Z][a-z]+) (\d{1,2}), (20\d{2})\b/.exec(column(line, 20, 125));
        if (header) dates.add(iso(Number(header[3]), monthNames.indexOf(header[1]) + 1, Number(header[2])));
      }
      if (!/^Statement period activity summary$/i.test(column(line, 25, 250))) continue;
      const accountLine = pageLines
        .slice(Math.max(0, i - 2), i + 3)
        .filter((other) => Math.abs(other.y - line.y) < 7)
        .map((other) => column(other, 340, 600))
        .join(" ");
      const account = /Account number:\s*(\d{4,20})\b/i.exec(accountLine)?.[1];
      if (!account) reject();
      const heading = pageLines
        .slice(Math.max(0, i - 4), i)
        .filter((other) => line.y - other.y <= 38)
        .map((other) => column(other, 25, 335))
        .join(" ");
      const subtype = /\b(?:checking|clear access)\b/i.test(heading)
        ? "checking"
        : /\b(?:savings|way2save)\b/i.test(heading)
          ? "savings"
          : undefined;
      sections.push({ start: lines.length + i, account, subtype });
    }
    lines.push(...pageLines);
  }
  if (dates.size !== 1 || !sections.length) reject();
  return sections.map(({ account, subtype, start }, index) => {
    const selected = lines.slice(start, sections[index + 1]?.start ?? lines.length);
    return {
      account,
      parse(): Period {
        const { deposits, withdrawals, ...period } = summary(selected, 0, [...dates][0]);
        const entries = readRows(selected, { ...period, deposits, withdrawals });
        return { account, subtype, ...period, entries };
      },
    };
  });
}

export function parseWellsStatement(pages: StatementText[][], suffix: string): Period {
  if (!/^\d{4}$/.test(suffix)) reject("A linked account with four visible ending digits is required.");
  const matches = documentSections(pages).filter((s) => s.account.endsWith(suffix));
  if (matches.length !== 1)
    reject("Couldn’t match exactly one account ending in these digits. Check the account and PDF.");
  return matches[0].parse();
}

export function parseAllWellsStatements(pages: StatementText[][]) {
  return documentSections(pages).map((section) => section.parse());
}

export function combineWellsStatements(periods: Period[], balances: boolean) {
  const ordered = periods.slice().sort((a, b) => a.start.localeCompare(b.start));
  if (!ordered.length || new Set(ordered.map((p) => p.account)).size !== 1)
    reject("Select statements for the same account.");
  const csv = [balances ? "Date,Balance" : "Date,Description,Amount"];
  let gaps = 0;
  for (const [i, p] of ordered.entries()) {
    if (i > 0) {
      const prev = ordered[i - 1];
      const distance = days(prev.end, p.start);
      if (distance < 1) reject("Two statements overlap. Choose each statement period once.");
      if (distance === 1) verify(p.opening === prev.closing);
      else gaps++;
    }
    if (balances) csv.push(p.end + "," + (p.closing / 100).toFixed(2));
    else
      for (const row of p.entries)
        csv.push(
          [row.date, '"' + row.name.replaceAll('"', '""') + '"', (row.cents / 100).toFixed(2)].join(","),
        );
  }
  const content = csv.join("\n");
  if (csv.length > 5001 || new TextEncoder().encode(content).length > 1500000)
    reject("Choose fewer PDFs at a time. Fin accepts up to 5,000 rows and 1.5 MB of extracted data.");
  return {
    csv: content,
    count: csv.length - 1,
    suffix: ordered[0].account.slice(-4),
    pending: 0,
    pdf: {
      files: ordered.length,
      start: ordered[0].start,
      end: ordered.at(-1)!.end,
      gaps,
      periods: balances
        ? undefined
        : ordered.map(({ start, end, entries }) => ({
            start,
            end,
            entries: entries.length,
          })),
    },
  };
}
