import Decimal from "decimal.js";
import type { ImportInput } from "./index";
import { PLAID_PRIMARY_CATEGORIES } from "./plaid-categories";
import { statementAccounts } from "./statement-accounts";

const D = Decimal.clone({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export class ImportValidationError extends Error {}

function reject(message: string): never {
  throw new ImportValidationError(message);
}

export function isoDate(value: string) {
  const us = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const iso = us ? us[3] + "-" + us[1].padStart(2, "0") + "-" + us[2].padStart(2, "0") : value;
  if (
    !/^(19|20|21)\d\d-\d\d-\d\d$/.test(iso) ||
    !Number.isFinite(Date.parse(iso)) ||
    new Date(iso).toISOString().slice(0, 10) !== iso
  )
    reject("Use a valid YYYY-MM-DD or MM/DD/YYYY date.");
  return iso;
}
function decimal(raw: string, label: string, places = 4) {
  const cleaned = raw.replace(/^\((.*)\)$/, "-$1").replace(/^(-?)\$\s*/, "$1");
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(cleaned))
    reject("Check the " + label + " column. Expected a dollar or numeric value.");
  const n = new D(cleaned.replaceAll(",", ""));
  if (n.abs().gte("10000000000000") || n.decimalPlaces() > places)
    reject("Check the precision or size of " + label + ".");
  return n;
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const aliases: Record<string, string> = {
  groceries: "FOOD_AND_DRINK",
  restaurants: "FOOD_AND_DRINK",
  dining: "FOOD_AND_DRINK",
  food: "FOOD_AND_DRINK",
  fooddrink: "FOOD_AND_DRINK",
  shopping: "GENERAL_MERCHANDISE",
  merchandise: "GENERAL_MERCHANDISE",
  gas: "TRANSPORTATION",
  transit: "TRANSPORTATION",
  rent: "RENT_AND_UTILITIES",
  utilities: "RENT_AND_UTILITIES",
  payroll: "INCOME",
  salary: "INCOME",
};
function categoryOf(raw: string, name: string, amount: Decimal) {
  const code = normalize(raw);
  const known = PLAID_PRIMARY_CATEGORIES.find((x) => normalize(x) === code);
  if (known) return known;
  if (code === "transfer" || code === "transfers")
    return amount.isNegative() ? "TRANSFER_IN" : "TRANSFER_OUT";
  if (Object.hasOwn(aliases, code)) return aliases[code];
  // "Payments and Credits" can include refunds or rewards. Leave generic
  // payments eligible for review instead of silently excluding spending.
  if (
    /\b(?:credit card payment|payment[ ,\-]+thank you)\b/i.test(name) &&
    !/\b(?:refund|return|reversal|reversed|fee|rewards?)\b/i.test(name)
  )
    return "CREDIT_CARD_PAYMENT";
  if (/\b(?:payroll|direct dep(?:osit)?)\b/i.test(name) && amount.isNegative()) return "INCOME";
  return null;
}

type Cell = (...names: string[]) => string;
export type ParsedRow = ReturnType<typeof parseRow>;
function parseRow(get: Cell, opts: ImportInput, asOf: string, day: string) {
  const currency = get("currency", "currency code");
  if (currency && currency.toUpperCase() !== "USD") reject("Only USD is supported.");
  const externalId = get("id", "transaction id", "reference number");
  const name = get(
    "description",
    "merchant",
    "name",
    "payee",
    "original description",
    "security name",
    "memo",
  );
  if (name.length > 240 || externalId.length > 160) reject("Description or ID is too long.");
  const posted =
    opts.kind === "transactions" ? get("posted date", "posting date", "post date", "date posted") : "";
  const rawDate =
    posted ||
    get(
      "transaction date",
      "date",
      "posted date",
      "posting date",
      "post date",
      "run date",
      "trade date",
      "purchase date",
      "authorized date",
    );
  const date = opts.kind === "positions" ? asOf : isoDate(rawDate);
  if (date > day) reject("Use posted dates through today.");
  if (opts.kind === "balances") {
    if (date === day) reject("Use Update balance for today. History must be earlier than today.");
    const amount = decimal(get("balance", "ending balance", "closing balance", "current balance"), "balance");
    return { kind: opts.kind, date, amount: amount.toString() } as const;
  }
  if (opts.kind === "transactions") {
    if (!name) reject("A description or merchant is required.");
    const purchase =
      get("authorized date", "authorization date", "purchase date", "transaction date") ||
      (posted && get("date"));
    const authorizedDate = purchase ? isoDate(purchase) : null;
    if (authorizedDate && authorizedDate > day) reject("Use purchase dates through today.");
    const debit = get("debit", "withdrawal", "debit amount"),
      credit = get("credit", "deposit", "credit amount");
    let amount: Decimal;
    if (debit || credit) {
      const out = decimal(debit || "0", "debit").abs(),
        received = decimal(credit || "0", "credit").abs();
      if (!out.isZero() && !received.isZero()) reject("Fill either Debit or Credit.");
      amount = out.minus(received);
    } else
      amount = decimal(get("amount", "transaction amount", "amount usd"), "amount").times(
        opts.expensesPositive ? 1 : -1,
      );
    const time = get("time", "purchase time", "transaction time");
    if (time && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) reject("Time should be 24-hour HH:mm.");
    const category = categoryOf(get("category", "primary category", "type"), name, amount);
    return {
      kind: opts.kind,
      externalId,
      name,
      date,
      authorizedDate,
      time: time.slice(0, 5) || null,
      amount: amount.toString(),
      category,
    } as const;
  }
  const ticker = get("ticker", "symbol", "ticker symbol").toUpperCase();
  const action = get("action", "type").toLowerCase();
  const funding = opts.kind === "activity" && ["contribution", "deposit", "withdrawal"].includes(action);
  if (funding) {
    if (ticker && ticker !== "CASH") reject("For a deposit or withdrawal leave Symbol empty or use CASH.");
  } else if (!/^[A-Z0-9][A-Z0-9.\-]{0,15}$/.test(ticker)) reject("Enter a valid ticker.");
  const rawQty = get("quantity", "shares", "units"),
    rawPrice = get("price", "last price", "price usd", "share price", "current price");
  const quantity = decimal(rawQty || "0", "quantity", 8);
  const price = decimal(rawPrice || "0", "price", 6);
  if (quantity.lt(0) || price.lt(0)) reject("Use positive quantities and prices.");
  const value = quantity.times(price).toDecimalPlaces(4);
  if (value.gte("1000000000000000")) reject("Position too large.");
  if (opts.kind === "positions") {
    if (!quantity.gt(0) || !rawPrice) reject("Each position needs Quantity and Price.");
    const rawBasis = get("cost basis", "basis", "cost basis total", "total cost basis", "total cost");
    const basis = rawBasis ? decimal(rawBasis, "total cost basis") : null;
    if (basis?.lt(0)) reject("Total basis cannot be negative.");
    const acquired = get("acquired", "acquisition date", "date acquired", "purchase date");
    if (acquired && isoDate(acquired) > date) reject("Acquisition cannot follow the snapshot date.");
    const type =
      get("type", "security type", "asset class").toLowerCase() || (ticker === "CASH" ? "cash" : "equity");
    if (type.length > 40) reject("Type is too long.");
    return {
      kind: opts.kind,
      date,
      name: name || ticker,
      ticker,
      type,
      quantity: quantity.toFixed(),
      price: price.toFixed(),
      amount: value.toFixed(),
      basis: basis?.toFixed() ?? null,
      acquired: acquired ? isoDate(acquired) : null,
    } as const;
  }
  if (!funding && !["buy", "sell", "dividend", "reinvest", "fee"].includes(action))
    reject("Use buy, sell, dividend, reinvest, fee, contribution, deposit or withdrawal.");
  if (funding && (rawQty || rawPrice))
    reject("A cash movement needs an amount only. Leave Quantity and Price empty.");
  const trade = ["buy", "sell", "reinvest"].includes(action);
  if (trade && !quantity.gt(0)) reject("A trade needs a positive quantity.");
  const raw = get("amount", "amount usd", "net amount");
  if (!raw && (!rawPrice || !trade)) reject("Supply Amount or a trade price.");
  const amount = (raw ? decimal(raw, "amount").abs() : value).times(
    ["sell", "dividend", "contribution", "deposit"].includes(action) ? -1 : 1,
  );
  if (funding && amount.isZero()) reject("Use a nonzero cash movement.");
  return {
    kind: opts.kind,
    externalId,
    date,
    ticker: funding ? "" : ticker,
    name: name || (funding ? action[0].toUpperCase() + action.slice(1) : action + " " + ticker),
    action,
    quantity: rawQty ? quantity.toString() : null,
    price: rawPrice ? price.toString() : null,
    amount: amount.toString(),
  } as const;
}

export function parseImportRows(data: string[][], opts: ImportInput, day: string, postedOnly = false) {
  if (data.length < 2 || data.length > 5001) reject("Include a header and 1–5,000 data rows.");
  const [header, ...rows] = data;
  const headers = header.map(normalize);
  if (new Set(headers.filter(Boolean)).size !== headers.filter(Boolean).length)
    reject("Duplicate column names.");
  let sources;
  try {
    sources = statementAccounts(headers, rows);
  } catch {
    reject("Check the source account on every row before importing.");
  }
  if (sources && sources.accounts.length > 1)
    reject("Choose one source account per import. This file contains several accounts.");
  const asOf = opts.asOf ? isoDate(opts.asOf) : day;
  return rows.map((row, index) => {
    const get: Cell = (...names) => {
      for (const alias of names) {
        const value = row[headers.indexOf(normalize(alias))]?.trim();
        if (value) return value;
      }
      return "";
    };
    try {
      if (postedOnly) {
        const status = get("status", "transaction status");
        if (status && !/^(posted|settled|cleared|completed|processed|reconciled)$/i.test(status))
          reject("Use posted transactions only. Remove pending or unrecognized statuses.");
      }
      return parseRow(get, opts, asOf, day);
    } catch (e) {
      if (e instanceof ImportValidationError) reject("Row " + (index + 2) + " · " + e.message);
      throw e;
    }
  });
}

type ImportEntry = Extract<ParsedRow, { kind: "transactions" | "activity" }>;

export function importIdentity(entry: ImportEntry, accountId: string) {
  const occurred = entry.kind === "transactions" ? (entry.authorizedDate ?? entry.date) : entry.date;
  return [
    accountId,
    entry.kind,
    entry.externalId || [
      occurred,
      entry.name,
      entry.amount,
      entry.kind === "transactions" ? entry.time : [entry.ticker, entry.action, entry.quantity],
    ],
  ];
}
