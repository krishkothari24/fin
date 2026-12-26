import { reprice } from "./prices";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { AccountKind, ImportInput, ImportResult, PositionDraft, PriceUpdateInput, importIdentity } from "@fin/shared";
import { today } from "../calendar";
import { PrismaService } from "../prisma/prisma.service";
import { fingerprint, isoDate, parseImport, ParsedRow } from "./parse";
import { refreshImportedRecurring } from "./recurring";

const D = Prisma.Decimal;
type Position = Extract<ParsedRow, { kind: "positions" }>;
type HistoricalBalance = Extract<ParsedRow, { kind: "balances" }>;
type Entry = Exclude<ParsedRow, Position | HistoricalBalance>;
export interface BalanceInput {
  balance: string;
  minimum?: string;
  apr?: string;
  due?: string;
}
export interface AccountInput extends BalanceInput {
  name: string;
  institution: string;
  kind: AccountKind;
}

function groupPositions(rows: Position[]) {
  const groups = new Map<string, Position[]>();
  for (const p of rows) {
    const lots = groups.get(p.ticker) ?? [];
    if (lots.length && (lots[0].price !== p.price || lots[0].type !== p.type || lots[0].name !== p.name))
      throw new BadRequestException("Use the same name, price and type on all lots of " + p.ticker + ".");
    lots.push(p);
    groups.set(p.ticker, lots);
  }
  return groups;
}

export function identify(entries: Entry[], accountId: string) {
  const occurrences = new Map<string, number>();
  return entries.map((entry) => {
    const id = fingerprint(importIdentity(entry, accountId));
    const index = occurrences.get(id) ?? 0;
    if (entry.externalId && index) throw new BadRequestException("Duplicate transaction ID in this file.");
    occurrences.set(id, index + 1);
    return { entry, key: "import:" + id + ":" + index };
  });
}

@Injectable()
export class ImportsService {
  constructor(private readonly db: PrismaService) {}

  async create(userId: string, input: AccountInput) {
    const { kind, name, institution } = input;
    if (!name.trim() || !institution.trim())
      throw new BadRequestException("Enter an institution and account name.");
    const type =
      kind === "credit card"
        ? "credit"
        : ["checking", "savings"].includes(kind)
          ? "depository"
          : ["student", "mortgage"].includes(kind)
            ? "loan"
            : "investment";
    await this.db.profile.upsert({ where: { id: userId }, update: {}, create: { id: userId } });
    const item = await this.db.plaidItem.create({
      data: {
        userId,
        source: "import",
        plaidItemId: "import:" + randomUUID(),
        institutionName: institution.trim(),
        accessTokenCiphertext: "",
        lastSyncedAt: new Date(),
      },
    });
    const a = await this.db.account.create({
      data: {
        name: name.trim(),
        type,
        subtype: kind,
        itemId: item.id,
        plaidAccountId: "import:" + randomUUID(),
        taxStatus: type === "investment" ? (kind === "brokerage" ? "taxable" : "retirement") : null,
      },
    });
    await this.balance(userId, a.id, input);
    return { id: a.id };
  }

  private async account(userId: string, id: string) {
    const a = await this.db.account.findFirst({ where: { id, item: { userId, source: "import" } } });
    if (!a) throw new NotFoundException("Imported account not found.");
    return a;
  }
  async balance(userId: string, id: string, { balance, minimum, apr, due }: BalanceInput) {
    const a = await this.account(userId, id);
    if (a.type === "credit" || a.type === "loan") {
      const data = {
        minimumPaymentAmount: minimum ?? null,
        aprPercentage: apr ?? null,
        nextPaymentDueDate: due ? new Date(isoDate(due)) : null,
      };
      await this.db.liability.upsert({
        where: { accountId: id },
        update: data,
        create: { ...data, kind: a.type === "credit" ? "credit" : a.subtype!, accountId: id },
      });
    }
    return this.recordBalance(id, a.itemId, new D(balance), today());
  }

  private async recordBalance(id: string, itemId: string, balance: Prisma.Decimal, date: string) {
    await this.db.account.update({ where: { id }, data: { currentBalance: balance } });
    const day = new Date(date);
    await this.db.balanceSnapshot.upsert({
      where: { accountId_date: { accountId: id, date: day } },
      update: { current: balance },
      create: { accountId: id, date: day, current: balance },
    });
    await this.db.plaidItem.update({ where: { id: itemId }, data: { lastSyncedAt: new Date() } });
    return { id, balance: balance.toString() };
  }

  prices(userId: string, input: PriceUpdateInput) {
    return reprice(this.db, userId, input, this.recordBalance.bind(this));
  }

  // Only snapshots created by the statement importer are editable here.
  // Return every lot. Dropping unrecognized data during a price edit is unsafe.
  async draft(userId: string, id: string): Promise<PositionDraft> {
    const a = await this.account(userId, id);
    if (a.type !== "investment") throw new BadRequestException("Choose an investment account.");
    const holdings = await this.db.holding.findMany({
      where: { accountId: id },
      include: { security: true },
      orderBy: { security: { tickerSymbol: "asc" } },
    });
    const rows: PositionDraft["rows"] = [];
    for (const h of holdings) {
      const { tickerSymbol, name, type } = h.security;
      if (!tickerSymbol || h.institutionPrice == null || !Array.isArray(h.taxLots) || !h.taxLots.length)
        throw new ConflictException(
          "Some positions lack editable lots. Upload a complete holdings snapshot.",
        );
      for (const lot of h.taxLots) {
        if (
          !lot ||
          typeof lot !== "object" ||
          Array.isArray(lot) ||
          typeof lot.quantity !== "string" ||
          lot.short !== false ||
          (lot.acquired !== null && typeof lot.acquired !== "string") ||
          (lot.basis !== null && typeof lot.basis !== "string")
        )
          throw new ConflictException("Review lot details and upload a complete holdings snapshot.");
        rows.push({
          symbol: tickerSymbol,
          name: name ?? "",
          type: type ?? "equity",
          quantity: lot.quantity,
          price: h.institutionPrice.toFixed(),
          acquired: lot.acquired ?? "",
          basis: lot.basis ?? "",
        });
      }
    }
    return {
      rows,
      revision: fingerprint([a.id, a.updatedAt]),
      asOf:
        holdings
          .map((h) => h.institutionPriceAsOf?.toISOString().slice(0, 10))
          .filter(Boolean)
          .sort()
          .at(-1) ?? null,
      mixedDates: new Set(holdings.map((h) => h.institutionPriceAsOf?.getTime())).size > 1,
    };
  }

  /** Parse again and recompute the preview on commit inside the request's RLS transaction. */
  async run(userId: string, id: string, opts: ImportInput, legacyPhone = false): Promise<ImportResult> {
    const parsed = parseImport(opts);
    if (opts.confirmation)
      await this.db
        .$queryRaw`SELECT id FROM accounts WHERE id=${id}::uuid AND item_id IN (SELECT id FROM plaid_items WHERE user_id=${userId}::uuid) FOR UPDATE`;
    const a = await this.account(userId, id);
    const positions = opts.kind === "positions";
    if (opts.revision && opts.revision !== fingerprint([id, a.updatedAt]))
      throw new ConflictException(
        "The holdings or account changed. Reopen the editor to load the new values.",
      );
    if (opts.adjustBalance && opts.kind !== "transactions")
      throw new BadRequestException("Only bank and card transactions can update the balance.");
    if (opts.kind === "balances")
      return this.history(
        id,
        parsed.filter((r) => r.kind === "balances"),
        opts.confirmation,
      );
    const rows = parsed.filter((r) => r.kind !== "balances");
    if ((a.type === "investment") !== (opts.kind !== "transactions"))
      throw new BadRequestException("Choose a matching account type.");
    const groups = groupPositions(rows.filter((r): r is Position => r.kind === "positions"));
    const records = identify(
      rows.filter((r): r is Entry => r.kind !== "positions"),
      id,
    );
    // Older iPhone statements hashed Swift’s uppercase UUID. PostgreSQL
    // normalizes UUIDs to lowercase. Match either key even for external IDs,
    // which cannot be reconstructed from the stored transaction itself.
    const aliases = new Map<string,string>();
    if (legacyPhone && opts.kind === "transactions") {
      const legacy = identify(records.map((r) => r.entry), id.toUpperCase());
      legacy.forEach((row, i) => aliases.set(row.key, records[i].key));
    }
    const keys = [...records.map((r) => r.key), ...aliases.keys()];
    const existing = new Set(
      positions
        ? []
        : opts.kind === "transactions"
          ? (
              await this.db.transaction.findMany({
                where: { accountId: id, plaidTransactionId: { in: keys } },
                select: { plaidTransactionId: true },
              })
            ).map((t) => aliases.get(t.plaidTransactionId) ?? t.plaidTransactionId)
          : (
              await this.db.investmentTransaction.findMany({
                where: { accountId: id, plaidInvestmentTransactionId: { in: keys } },
                select: { plaidInvestmentTransactionId: true },
              })
            ).map((t) => t.plaidInvestmentTransactionId),
    );
    const fresh = records.filter((r) => !existing.has(r.key));
    const changes = positions ? rows : fresh.map((r) => r.entry);
    const replaced = positions ? await this.db.holding.count({ where: { accountId: id } }) : 0;
    const total = changes.reduce((sum, r) => sum.plus(r.amount), new D(0));
    if (total.abs().gte("1000000000000000"))
      throw new BadRequestException("Total exceeds the reporting limit.");
    const debt = a.type === "credit" || a.type === "loan";
    const balanceAfter = opts.adjustBalance
      ? (a.currentBalance ?? new D(0)).plus(debt ? total : total.negated()).toString()
      : undefined;
    const confirmation = fingerprint([id, a.updatedAt, rows, changes.length, replaced, balanceAfter]);
    const result: ImportResult = {
      balanceAfter,
      rows: rows.length,
      changes: changes.length,
      duplicates: existing.size,
      replaced,
      total: total.toString(),
      confirmation,
      applied: false,
      preview: changes.slice(0, 8).map((r) => ({
        date: r.date,
        name: r.name,
        description:
          r.kind === "transactions"
            ? (r.category ?? "Uncategorized")
            : (r.ticker || "Cash") + " · " + (r.kind === "activity" ? r.action : r.quantity + " shares"),
        amount: r.amount,
      })),
    };
    if (!opts.confirmation) return result;
    if (opts.confirmation !== confirmation)
      throw new ConflictException("Account or file changed. Preview again.");
    if (opts.kind === "transactions") {
      const data: Prisma.TransactionCreateManyInput[] = fresh.flatMap(({ entry: r, key }) =>
        r.kind !== "transactions"
          ? []
          : [
              {
                accountId: id,
                plaidTransactionId: key,
                name: r.name,
                merchantName: r.name,
                amount: r.amount,
                purchaseTime: r.time,
                authorizedDate: r.authorizedDate ? new Date(r.authorizedDate) : null,
                date: new Date(r.date),
                pfcPrimary: r.category,
              },
            ],
      );
      await this.db.transaction.createMany({ data });
      if (balanceAfter !== undefined && data.length)
        await this.recordBalance(id, a.itemId, new D(balanceAfter), today());
      if (data.length) await refreshImportedRecurring(this.db, userId, id);
    } else {
      const symbols = [
        ...new Set(changes.flatMap((r) => (r.kind === "transactions" || !r.ticker ? [] : [r.ticker]))),
      ];
      if (symbols.length > 1000)
        throw new BadRequestException("Use at most 1,000 different tickers per file.");
      const securityKey = (symbol: string) => "import:" + id + ":" + symbol;
      const catalog = symbols.map((symbol) => {
        const p = groups.get(symbol)?.[0];
        return {
          plaidSecurityId: securityKey(symbol),
          ownerId: userId,
          tickerSymbol: symbol,
          name: p?.name ?? symbol,
          type: p?.type ?? "other",
          isCashEquivalent: p?.type === "cash",
        };
      });
      if (catalog.length) await this.db.security.createMany({ data: catalog, skipDuplicates: true });
      const securities = await this.db.security.findMany({
        where: { ownerId: userId, plaidSecurityId: { in: catalog.map((c) => c.plaidSecurityId) } },
      });
      const bySymbol = new Map(securities.map((s) => [s.tickerSymbol, s]));
      if (positions) {
        await this.db.holding.deleteMany({ where: { accountId: id } });
        const data: Prisma.HoldingCreateManyInput[] = [];
        for (const [ticker, lots] of groups) {
          const security = bySymbol.get(ticker)!;
          const first = lots[0];
          if (security.name !== first.name || security.type !== first.type)
            await this.db.security.update({
              where: { id: security.id },
              data: { type: first.type, name: first.name, isCashEquivalent: first.type === "cash" },
            });
          const sum = (field: "basis" | "quantity" | "amount") =>
            lots.reduce((v, l) => v.plus(l[field] ?? 0), new D(0));
          data.push({
            accountId: id,
            securityId: security.id,
            institutionPrice: first.price,
            institutionPriceAsOf: new Date(first.date),
            quantity: sum("quantity"),
            institutionValue: sum("amount"),
            costBasis: lots.every((l) => l.basis !== null) ? sum("basis") : null,
            taxLots: lots.map((l) => ({
              acquired: l.acquired,
              quantity: l.quantity,
              value: l.amount,
              basis: l.basis,
              short: false,
            })),
          });
        }
        await this.db.holding.createMany({ data });
        await this.recordBalance(id, a.itemId, total, today());
      } else {
        const data: Prisma.InvestmentTransactionCreateManyInput[] = fresh.flatMap(({ entry: r, key }) =>
          r.kind !== "activity"
            ? []
            : [
                {
                  accountId: id,
                  plaidInvestmentTransactionId: key,
                  securityId: r.ticker ? bySymbol.get(r.ticker)!.id : null,
                  date: new Date(r.date),
                  name: r.name,
                  type: !r.ticker ? "cash" : r.action === "reinvest" ? "buy" : r.action,
                  subtype: r.action,
                  quantity: r.quantity,
                  price: r.price,
                  amount: r.amount,
                },
              ],
        );
        await this.db.investmentTransaction.createMany({ data });
      }
    }
    await this.db.plaidItem.update({ where: { id: a.itemId }, data: { lastSyncedAt: new Date() } });
    return { ...result, applied: true };
  }
  /** The current balance is reconciled separately. Only replace historical
   * closing balances for the supplied dates, inside the same account lock
   * and user transaction as confirmation. */
  private async history(id: string, rows: HistoricalBalance[], commit?: string): Promise<ImportResult> {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    if (new Set(rows.map((r) => r.date)).size !== rows.length)
      throw new BadRequestException("Use one closing balance per date.");
    const existing = await this.db.balanceSnapshot.findMany({
      where: { accountId: id, date: { in: rows.map((r) => new Date(r.date)) } },
      select: { date: true, current: true },
      orderBy: { date: "asc" },
    });
    const before = new Map(existing.map((r) => [r.date.toISOString().slice(0, 10), r.current?.toString()]));
    const changed = rows.filter((r) => before.get(r.date) !== r.amount);
    const confirmation = fingerprint([id, "balances", rows, [...before]]);
    const result: ImportResult = {
      rows: rows.length,
      changes: changed.length,
      duplicates: rows.length - changed.length,
      replaced: changed.filter((r) => before.has(r.date)).length,
      total: rows.at(-1)!.amount,
      applied: false,
      confirmation,
      preview: changed.slice(0, 8).map(({ date, amount }) => ({
        date,
        amount,
        name: before.has(date) ? "Replace balance" : "Add balance",
        description: before.has(date) ? "Previously " + (before.get(date) ?? "unknown") : "Historical close",
      })),
    };
    if (!commit) return result;
    if (commit !== confirmation) throw new ConflictException("History or file changed. Preview again.");
    if (changed.length) {
      await this.db.balanceSnapshot.deleteMany({
        where: { accountId: id, date: { in: changed.map((r) => new Date(r.date)) } },
      });
      await this.db.balanceSnapshot.createMany({
        data: changed.map((r) => ({ accountId: id, date: new Date(r.date), current: r.amount })),
      });
    }
    return { ...result, applied: true };
  }
  async removeActivity(userId: string, accountId: string, id: string) {
    await this.account(userId, accountId);
    const { count } = await this.db.investmentTransaction.deleteMany({ where: { id, accountId } });
    if (!count) throw new NotFoundException();
    return { removed: true };
  }
  async removeEntry(userId: string, accountId: string, id: string) {
    await this.account(userId, accountId);
    const { count } = await this.db.transaction.deleteMany({ where: { id, accountId } });
    if (!count) throw new NotFoundException();
    await refreshImportedRecurring(this.db, userId, accountId);
    return { removed: true };
  }
}
