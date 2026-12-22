// Offline only. There is no HTTP endpoint or background job for this command.
// The launcher supplies a freshly checked batch and the restricted trial URL
// on a private pipe. Only aggregate counts and calendar dates are returned.
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import { readFileSync } from "node:fs";
import type { ImportInput, StatementPeriod } from "@fin/shared";
import { today } from "../calendar";
import { cardRows } from "../imports/card-statements";
import { historyReady, linkedHistory } from "../imports/linked-history";
import { parseImport } from "../imports/parse";
import { validatePeriods } from "../imports/statement-periods";
import { PrismaService } from "../prisma/prisma.service";
import { PERSONAL_ID } from "./identity";

type Close = { start: string; end: string; opening: number; closing: number };
type Statement = {
  csv: string;
  suffix: string;
  subtype: "checking" | "savings" | "credit card";
  count: number;
  periods: StatementPeriod[];
  closes: Close[];
};
type Options = { apply: boolean; fillCloses: boolean };
type SavedRow = {
  date: Date;
  amount: Prisma.Decimal;
  plaidTransactionId: string;
  currency: string | null;
};
type Expected = { date: string; amount: string };
type CardPosting = Expected & { authorizedDate: string | null; name: string };
type SavedCardPosting = SavedRow & {
  authorizedDate: Date | null;
  name: string;
  merchantName: string | null;
};
const iso = (date: Date) => date.toISOString().slice(0, 10);
const money = (cents: number) => new Prisma.Decimal(cents).dividedBy(100);
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Statement verification failed.");
}

/** Independent audit, never a deduplication rule. Plaid often uses a
 * different description. Consume each posted date + signed amount once,
 * preserving repeated identical purchases. Pending authorizations are excluded. */
export function comparePosted(expected: Expected[], saved: SavedRow[]) {
  const left = new Map<string, number>();
  for (const r of expected) {
    const key = r.date + "|" + r.amount;
    left.set(key, (left.get(key) ?? 0) + 1);
  }
  let plaid = 0,
    imported = 0,
    extra = 0;
  for (const r of saved) {
    const key = iso(r.date) + "|" + r.amount.toString();
    const remaining = left.get(key);
    if (!remaining || r.currency !== "USD") {
      extra++;
      continue;
    }
    left.set(key, remaining - 1);
    if (r.plaidTransactionId.startsWith("history:")) imported++;
    else plaid++;
  }
  const missing = expected.length - plaid - imported;
  const months = [...new Set([...left].filter(([, n]) => n > 0).map(([key]) => key.slice(0, 7)))];
  return { plaid, imported, missing, extra, months };
}

export function cardExceptions(expected: CardPosting[], saved: SavedCardPosting[]) {
  const key = (date: string, amount: string) => JSON.stringify([date, amount]);
  const fileKeys = new Map<string, number>();
  const savedKeys = new Map<string, number>();
  for (const row of expected) {
    const id = key(row.date, row.amount);
    fileKeys.set(id, (fileKeys.get(id) ?? 0) + 1);
  }
  for (const row of saved) {
    if (row.currency !== "USD") continue;
    const id = key(iso(row.date), row.amount.toString());
    savedKeys.set(id, (savedKeys.get(id) ?? 0) + 1);
  }
  const wanted = expected.filter((row) => {
    const id = key(row.date, row.amount);
    return fileKeys.get(id)! > (savedKeys.get(id) ?? 0);
  });
  const extra = saved.filter((row) => {
    const id = key(iso(row.date), row.amount.toString());
    return row.currency !== "USD" || savedKeys.get(id)! > (fileKeys.get(id) ?? 0);
  });
  const merchant = (name: string) =>
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  // Report evidence without returning merchants, amounts, or transaction IDs.
  // Keep partially matched groups intact instead of assigning repeated charges.
  return extra.map((row) => {
    const date = iso(row.date);
    const authorized = row.authorizedDate && iso(row.authorizedDate);
    const nearby = wanted.filter(
      (candidate) => Math.abs(Date.parse(date) - Date.parse(candidate.date)) <= 7 * 86_400_000,
    );
    const names = [row.name, row.merchantName ?? ""].map(merchant).filter(Boolean);
    const sameMerchant = (candidate: CardPosting) => names.includes(merchant(candidate.name));
    const sameAmount = nearby.filter(
      (candidate) => row.currency === "USD" && row.amount.eq(candidate.amount),
    );
    const samePurchaseDate = sameAmount.filter(
      (candidate) => candidate.authorizedDate && candidate.authorizedDate === (authorized ?? date),
    );
    return {
      sameAmount: sameAmount.length,
      sameAmountAndPurchaseDate: samePurchaseDate.length,
      sameAmountAndMerchant: sameAmount.filter(sameMerchant).length,
      sameAmountPurchaseDateAndMerchant: samePurchaseDate.filter(sameMerchant).length,
      sameDateAndMerchant: nearby.filter((candidate) => candidate.date === date && sameMerchant(candidate))
        .length,
    };
  });
}

/** Compare only the part reserved for the provider. Sorting within each
 * signed amount checks multiplicity without assigning identities to repeated
 * purchases. A date difference is never an exact match or a reason to write
 * a row inside the protected window. */
export function protectedCardAudit(rows: CardPosting[], saved: SavedCardPosting[], end: string) {
  const protectedRows = rows.filter((r) => r.date > end);
  const provider = saved.filter((r) => iso(r.date) > end);
  if (
    !provider.length ||
    provider.length !== protectedRows.length ||
    provider.some((r) => r.currency !== "USD" || r.plaidTransactionId.startsWith("history:"))
  )
    return null;
  const dates = new Map<string, string[]>();
  for (const r of provider) {
    const amount = r.amount.toString();
    if (!dates.has(amount)) dates.set(amount, []);
    dates.get(amount)!.push(iso(r.date));
  }
  for (const list of dates.values()) list.sort();
  let maxDays = 0;
  for (const row of protectedRows.slice().sort((a, b) => b.date.localeCompare(a.date))) {
    const date = dates.get(row.amount)?.pop();
    if (!date) return null;
    maxDays = Math.max(maxDays, Math.abs(Date.parse(date) - Date.parse(row.date)) / 86400000);
    if (maxDays > 7) return null;
  }
  const exact = comparePosted(protectedRows, provider);
  return { rows: provider.length, exact: exact.plaid, differentDates: exact.extra, maxDays };
}

function validateBatch(statement: Statement) {
  const { csv, periods, closes, count } = statement;
  check(/^\d{4}$/.test(statement.suffix) && periods.length === closes.length && periods.length > 0);
  if (statement.subtype === "credit card") {
    const rows = cardRows(
      csv,
      periods.map((p, i) => {
        const c = closes[i];
        check(c.start === p.start && c.end === p.end && c.end < today());
        return { ...p, opening: c.opening, closing: c.closing };
      }),
    );
    check(rows.length === count);
    return rows;
  }
  check(["checking", "savings"].includes(statement.subtype));
  check(csv.split("\n", 1)[0] === "Date,Description,Amount" && Buffer.byteLength(csv) <= 1_500_000);
  const parsed =
    count === 0 && csv === "Date,Description,Amount" ? [] : parseImport({ kind: "transactions", csv }, true);
  const rows = parsed.filter((row) => row.kind === "transactions");
  check(rows.length === count && periods.length === closes.length);
  validatePeriods(periods, rows, today());
  for (const [index, p] of periods.entries()) {
    const c = closes[index];
    check(p.end < today() && p.start === c.start && p.end === c.end);
    check(Number.isSafeInteger(c.opening) && Number.isSafeInteger(c.closing));
    // Fin stores expenses as positive. Verify the sign after CSV conversion.
    const calculated = rows
      .filter((r) => r.date >= p.start && r.date <= p.end)
      .reduce((balance, r) => balance.minus(r.amount), money(c.opening));
    check(calculated.eq(money(c.closing)));
  }
  return rows;
}

async function balances(db: PrismaService, id: string, closes: Close[]) {
  const saved = await db.balanceSnapshot.findMany({
    where: { accountId: id, date: { in: closes.map((c) => new Date(c.end)) } },
    select: { date: true, current: true },
  });
  const byDate = new Map(saved.map((s) => [iso(s.date), s.current]));
  const missing = closes.filter((c) => !byDate.has(c.end)).map((c) => c.end);
  const conflicts = closes
    .filter((c) => byDate.has(c.end) && !byDate.get(c.end)?.eq(money(c.closing)))
    .map((c) => c.end);
  return { matched: saved.length - conflicts.length, missing, conflicts };
}

async function processStatement(db: PrismaService, userId: string, statement: Statement, options: Options) {
  const { subtype, suffix, count, periods, closes, csv } = statement;
  const card = subtype === "credit card";
  const rows = validateBatch(statement);
  const summary = { subtype, transactions: count, statements: periods.length };
  const matches = (
    await db.account.findMany({
      where: {
        currency: "USD",
        type: card ? "credit" : "depository",
        mask: suffix,
        item: { userId, source: "plaid" },
      },
      select: {
        id: true,
        subtype: true,
        currentBalance: true,
        availableBalance: true,
        updatedAt: true,
        item: {
          select: {
            institutionName: true,
            status: true,
            lastSyncedAt: true,
            syncProgress: true,
          },
        },
      },
    })
  ).filter((a) => (card ? /\bcapital\s*one\b/i : /\bwells\s+fargo\b/i).test(a.item.institutionName ?? ""));
  if (matches.length !== 1 || (matches[0].subtype !== subtype && !(card && matches[0].subtype === null)))
    return { ...summary, status: matches.length ? "ambiguous" : "unmatched" };
  const { id, item } = matches[0];
  const before = await balances(db, id, closes);
  if (!historyReady(item)) return { ...summary, status: "refresh-required", balances: before };
  if (!card && before.conflicts.length) return { ...summary, status: "check-balances", balances: before };
  const activity: ImportInput = card
    ? {
        kind: "transactions",
        csv,
        cardStatements: periods.map((p, i) => ({ ...p, ...closes[i] })),
        fillCloses: options.fillCloses,
      }
    : { kind: "transactions", csv, periods };
  // CSV-only days outside verified cycles do not prove a whole day's activity.
  const supplemental = [
    ...new Set(
      rows.filter((r) => !periods.some((p) => p.start <= r.date && p.end >= r.date)).map((r) => r.date),
    ),
  ];
  const preview = await linkedHistory(db, userId, id, activity);
  const savedPostings = () =>
    db.transaction.findMany({
      where: {
        accountId: id,
        pending: false,
        OR: [
          ...periods.map((p) => ({
            date: { gte: new Date(p.start), lte: new Date(p.end) },
          })),
          { date: { in: supplemental.map((d) => new Date(d)) } },
        ],
      },
      select: {
        date: true,
        amount: true,
        currency: true,
        plaidTransactionId: true,
        authorizedDate: true,
        name: true,
        merchantName: true,
      },
      orderBy: [{ date: "asc" }, { plaidTransactionId: "asc" }],
    });
  const postings = await savedPostings();
  const previous = comparePosted(rows, postings);
  const boundary = preview.history!.end;
  const reserved = card ? protectedCardAudit(rows, postings, boundary) : null;
  // The only permissible discrepancy is confined to an untouched provider
  // window with identical signed amounts and counts. Every older posting
  // must be accounted for exactly before we can commit.
  const isolated =
    reserved &&
    reserved.differentDates === previous.extra &&
    reserved.differentDates === preview.history?.protectedMissing &&
    reserved.exact === preview.history?.protectedMatched &&
    previous.missing === preview.changes + reserved.differentDates &&
    !preview.history?.conflictingPeriods;
  if ((previous.extra && !isolated) || preview.changes > previous.missing || preview.history?.overlap)
    return {
      ...summary,
      status: "review-overlap",
      previous,
      ...(card
        ? {
            eligible: preview.changes,
            protectedMatched: preview.history?.protectedMatched,
            protectedMissing: preview.history?.protectedMissing,
            exceptions: cardExceptions(rows, postings),
          }
        : {}),
      balances: before,
    };
  const balanceFile: ImportInput = {
    kind: "balances",
    csv: ["Date,Balance", ...closes.map((c) => c.end + "," + money(c.closing).toFixed(2))].join("\n"),
  };
  let added = 0,
    addedCloses = 0;
  if (options.apply && (preview.changes || preview.history?.addedDays || preview.closes?.changes)) {
    const saved = await linkedHistory(db, userId, id, {
      ...activity,
      confirmation: preview.confirmation,
    });
    check(saved.applied && saved.changes === preview.changes);
    added = saved.changes;
    addedCloses = saved.closes?.changes ?? 0;
  }
  if (!card && options.apply && options.fillCloses && before.missing.length) {
    const plan = await linkedHistory(db, userId, id, balanceFile);
    if (plan.changes) {
      const saved = await linkedHistory(db, userId, id, {
        ...balanceFile,
        confirmation: plan.confirmation,
      });
      check(saved.applied && saved.changes === plan.changes);
      addedCloses = saved.changes;
    }
  }
  const persisted = options.apply ? await savedPostings() : postings;
  const after = comparePosted(rows, persisted);
  if (options.apply && card) {
    const readOnly = (entries: SavedCardPosting[]) =>
      entries.filter((r) => iso(r.date) > boundary || !r.plaidTransactionId.startsWith("history:"));
    check(JSON.stringify(readOnly(persisted)) === JSON.stringify(readOnly(postings)));
    const current = await db.account.findUniqueOrThrow({
      where: { id },
      select: { currentBalance: true, availableBalance: true, updatedAt: true },
    });
    check(
      current.updatedAt.getTime() === matches[0].updatedAt.getTime() &&
        current.currentBalance?.toString() === matches[0].currentBalance?.toString() &&
        current.availableBalance?.toString() === matches[0].availableBalance?.toString(),
    );
  }
  const checked = options.apply ? await balances(db, id, closes) : before;
  check(
    after.plaid === previous.plaid &&
      after.extra === previous.extra &&
      previous.missing - added === after.missing,
  );
  check(
    checked.conflicts.length === before.conflicts.length && checked.matched === before.matched + addedCloses,
  );
  if (options.apply) {
    const repeat = await linkedHistory(db, userId, id, activity);
    check(!repeat.changes && !repeat.history?.addedDays && !repeat.closes?.changes);
  }
  return {
    ...summary,
    status: options.apply ? (after.missing ? "partial" : "verified") : "preview",
    alreadyImported: previous.imported,
    plaid: previous.plaid,
    eligible: preview.changes,
    added,
    missing: after.missing,
    missingMonths: after.months,
    ...(reserved ? { protectedWindow: reserved } : {}),
    balances: { ...checked, added: addedCloses },
  };
}

export async function importStatementBatch(
  db: PrismaService,
  userId: string,
  batch: Statement[],
  options: Options,
) {
  check(batch.length > 0 && batch.length <= 12 && new Set(batch.map((b) => b.suffix)).size === batch.length);
  return db.withUserContext(userId, async () => {
    const results = [];
    for (const statement of batch) results.push(await processStatement(db, userId, statement, options));
    return results;
  });
}

async function main() {
  check(process.env.FIN_LOCAL_TRIAL === "guided" && !process.env.DATABASE_URL && !process.env.DIRECT_URL);
  const { url, batch, options } = JSON.parse(readFileSync(0, "utf8"));
  check(typeof options.apply === "boolean" && typeof options.fillCloses === "boolean");
  check(/^postgresql:\/\/app_runtime:[a-f0-9]{64}@127\.0\.0\.1:55449\/postgres$/.test(url));
  const db = new PrismaService(new ConfigService({ DATABASE_URL: url }));
  try {
    check(await db.isRuntimeIsolated());
    const results = await importStatementBatch(db, PERSONAL_ID, batch, options);
    process.stdout.write(JSON.stringify(results));
  } finally {
    await db.onModuleDestroy();
  }
}
if (require.main === module)
  void main().catch(() => {
    // Never print an exception, SQL text, input path or a URL with credentials.
    process.exitCode = 1;
  });
