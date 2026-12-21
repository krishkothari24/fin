import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import type { PriceUpdateInput, PricePreview } from "@fin/shared";
import { today } from "../calendar";
import { PrismaService } from "../prisma/prisma.service";
import { fingerprint, isoDate } from "./parse";
const D = Prisma.Decimal;
const amount = z.string().regex(/^\d+(?:\.\d+)?$/);
const lotSchema = z
  .array(
    z
      .object({
        quantity: amount,
        value: amount,
        basis: amount.nullable(),
        acquired: z.iso.date().nullable(),
        short: z.literal(false),
      })
      .passthrough(),
  )
  .min(1);

export function readPrices(csv: string) {
  let rows: string[][];
  try {
    rows = parse(csv, { skip_empty_lines: true, bom: true, trim: true, max_record_size: 200 });
  } catch {
    throw new BadRequestException("Use a Symbol,Price header followed by one row per ticker.");
  }
  const header = rows.shift()?.map((h) => h.trim().toLowerCase());
  if (
    !header ||
    header.length !== 2 ||
    !["symbol", "ticker"].includes(header[0]) ||
    !["price", "close", "last price"].includes(header[1])
  )
    throw new BadRequestException("Use two columns with a Symbol,Price header.");
  if (!rows.length || rows.length > 1000) throw new BadRequestException("Enter prices for 1–1,000 tickers.");
  const prices = new Map<string, Prisma.Decimal>();
  for (const [i, [raw, entry]] of rows.entries()) {
    const symbol = raw.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9.\-]{0,15}$/.test(symbol) || symbol === "CASH")
      throw new BadRequestException("Use a security ticker on row " + (i + 2) + ". Cash cannot be repriced.");
    if (prices.has(symbol)) throw new BadRequestException("Enter one price for " + symbol + ".");
    const price = entry?.trim().replace(/^\$/, "");
    if (!/^\d{1,13}(\.\d{1,6})?$/.test(price) || new D(price).lte(0))
      throw new BadRequestException(
        "Enter a positive USD price with up to six decimal places for " + symbol + ".",
      );
    prices.set(symbol, new D(price));
  }
  return prices;
}

export function priceLots(
  taxLots: unknown,
  quantity: Prisma.Decimal,
  oldValue: Prisma.Decimal,
  price: Prisma.Decimal,
  asOf: string,
) {
  const checked = lotSchema.safeParse(taxLots);
  const incomplete = () =>
    new BadRequestException("Lot details do not match this holding. Import a complete snapshot first.");
  if (!checked.success) throw incomplete();
  let shares = new D(0),
    before = new D(0),
    value = new D(0);
  const lots = checked.data.map((lot) => {
    if (lot.acquired && lot.acquired > asOf)
      throw new BadRequestException("The price date is earlier than a purchase.");
    const units = new D(lot.quantity);
    if (units.lte(0)) throw incomplete();
    shares = shares.plus(units);
    before = before.plus(lot.value);
    // Match the lot rounding convention in the full snapshot importer.
    const next = units.times(price).toDecimalPlaces(4);
    value = value.plus(next);
    return { ...lot, value: next.toFixed() };
  });
  if (!shares.eq(quantity) || !before.eq(oldValue)) throw incomplete();
  if (value.gte("1000000000000000")) throw new BadRequestException("Position exceeds the reporting limit.");
  return { lots, value };
}

// Called within the request's user-scoped transaction. Lock accounts in a
// consistent order on commit, just as full snapshot edits do for one account.
export async function reprice(
  db: PrismaService,
  userId: string,
  input: PriceUpdateInput,
  saveBalance: (id: string, itemId: string, balance: Prisma.Decimal, date: string) => Promise<unknown>,
): Promise<PricePreview> {
  const { accountIds: ids } = input;
  const prices = readPrices(input.csv);
  const asOf = isoDate(input.asOf);
  const day = today();
  if (asOf > day) throw new BadRequestException("Choose a price date through today.");
  if (input.confirmation)
    await db.$queryRaw`
    SELECT a.id FROM accounts a JOIN plaid_items i ON a.item_id=i.id
    WHERE a.id=ANY(ARRAY[${Prisma.join(ids)}]::uuid[]) AND i.user_id=${userId}::uuid
    AND i.source='import' AND a.type='investment' AND NOT a.is_hidden ORDER BY a.id FOR UPDATE OF a`;
  const accounts = await db.account.findMany({
    where: {
      id: { in: ids },
      type: "investment",
      isHidden: false,
      currency: "USD",
      item: { userId, source: "import" },
    },
    select: {
      id: true,
      itemId: true,
      name: true,
      currentBalance: true,
      updatedAt: true,
      holdings: {
        where: { security: { tickerSymbol: { in: [...prices.keys()] } } },
        include: { security: { select: { tickerSymbol: true, isCashEquivalent: true, type: true } } },
        orderBy: { id: "asc" },
      },
    },
    orderBy: { id: "asc" },
  });
  if (accounts.length !== ids.length)
    throw new NotFoundException("Choose visible, imported USD investment accounts.");
  const positions: PricePreview["positions"] = [];
  const balances: PricePreview["balances"] = [];
  const batch: Array<{ id: string; price: string; value: string; lots: unknown }> = [];
  const missing = new Set(prices.keys());
  let total = new D(0);
  for (const a of accounts) {
    let delta = new D(0);
    const start = batch.length;
    for (const h of a.holdings) {
      const symbol = h.security.tickerSymbol!;
      const price = prices.get(symbol)!;
      if (
        h.currency !== "USD" ||
        h.security.isCashEquivalent ||
        h.security.type === "cash" ||
        h.quantity == null ||
        h.institutionPrice == null ||
        h.institutionValue == null
      )
        throw new BadRequestException("Only complete, non-cash USD positions can be repriced.");
      const previousDate = h.institutionPriceAsOf?.toISOString().slice(0, 10) ?? null;
      if (previousDate && previousDate > asOf)
        throw new ConflictException("A newer price for " + symbol + " is already recorded. Check the date.");
      missing.delete(symbol);
      if (price.eq(h.institutionPrice) && asOf === previousDate) continue;
      const { lots, value } = priceLots(h.taxLots, h.quantity, h.institutionValue, price, asOf);
      const change = value.minus(h.institutionValue);
      delta = delta.plus(change);
      positions.push({
        accountId: a.id,
        symbol,
        oldPrice: h.institutionPrice.toFixed(),
        newPrice: price.toFixed(),
        previousDate,
        quantity: h.quantity.toFixed(),
        change: change.toFixed(),
      });
      batch.push({ id: h.id, price: price.toFixed(), value: value.toFixed(), lots });
    }
    if (start === batch.length) continue;
    if (!a.currentBalance) throw new BadRequestException("Set the account balance before updating prices.");
    const next = a.currentBalance.plus(delta);
    if (next.abs().gte("1000000000000000"))
      throw new BadRequestException("Balance exceeds the reporting limit.");
    total = total.plus(delta);
    balances.push({
      accountId: a.id,
      name: a.name,
      before: a.currentBalance.toFixed(),
      after: next.toFixed(),
      change: delta.toFixed(),
    });
  }
  if (missing.size)
    throw new BadRequestException(
      "No matching position in these accounts for " + [...missing].slice(0, 5).join(", ") + ".",
    );
  const confirmation = fingerprint([userId, day, asOf, input.csv, accounts]);
  if (input.confirmation && confirmation !== input.confirmation)
    throw new ConflictException("Prices or accounts changed. Preview again.");
  if (!batch.length) throw new BadRequestException("These prices and dates are already up to date.");
  if (input.confirmation) {
    const changed = await db.$executeRaw`
      UPDATE holdings AS h SET institution_price=u.price, institution_price_as_of=${asOf}::date,
        institution_value=u.value,tax_lots=u.lots,updated_at=NOW()
      FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS u(id uuid,price numeric,value numeric,lots jsonb)
      WHERE h.id=u.id`;
    if (changed !== batch.length) throw new ConflictException("Holdings changed. Preview again.");
    for (const b of balances) {
      const a = accounts.find((a) => a.id === b.accountId)!;
      await saveBalance(a.id, a.itemId, new D(b.after), day);
    }
  }
  return { positions, balances, asOf, change: total.toFixed(), confirmation, applied: !!input.confirmation };
}
