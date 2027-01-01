import { z } from "zod";
import { Decimal } from "decimal.js";
import type {
  AccountBase,
  ItemGetResponse,
  TransactionsSyncResponse,
  InvestmentsHoldingsGetResponse,
  InvestmentsTransactionsGetResponse,
} from "plaid";
import { checkPinnedAccounts, pinnedKind } from "../src/local/plaid-trial";
import { bankBatch, investmentBatch } from "../src/local/phone-batches";
import { TransactionReader, plaidCode } from "../src/sync/reader";
import { InvestmentReader } from "../src/investments/reader";
import { Failure, requireOk } from "./auth-edge";

const id = z.string().trim().min(1).max(256);
const key = z.string().regex(/^[a-zA-Z0-9_-]{12,256}$/);
export const keysSchema = z.strictObject({ client_id: key, secret: key });
const pin = z.strictObject({
  id: z.uuid(),
  plaidAccountId: id,
  type: z.enum(["credit", "depository", "investment"]),
  subtype: z.string().max(128).nullable(),
});
export const grantSchema = z.strictObject({
  id: z.uuid(),
  item: id,
  kind: z.enum(["bank", "brokerage"]),
  token: z.string().startsWith("access-production-").max(256),
  pins: z.array(pin).min(1).max(100),
});
export const transferSchema = z.strictObject({
  action: z.literal("adopt"),
  owner: z.uuid(),
  keys: keysSchema,
  grants: z.array(grantSchema).min(1).max(10),
});
type Grant = z.infer<typeof grantSchema>;
type Transfer = z.infer<typeof transferSchema>;

const endpoints = [
  "item/get",
  "accounts/get",
  "transactions/sync",
  "investments/holdings/get",
  "investments/transactions/get",
] as const;

// Production is deliberately read-only. No Link, exchange, removal,
// paid balance refresh or new product initialization is available here.
export class ExistingPlaid {
  readonly trial = true;
  constructor(private keys: z.infer<typeof keysSchema>) {}
  private async call<T>(
    path: (typeof endpoints)[number],
    token: string,
    data: Record<string, unknown> = {},
  ): Promise<T> {
    requireOk(endpoints.includes(path) && token.startsWith("access-production-"));
    const response = await fetch("https://production.plaid.com/" + path, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(26000),
      headers: {
        "Content-Type": "application/json",
        "PLAID-CLIENT-ID": this.keys.client_id,
        "PLAID-SECRET": this.keys.secret,
      },
      body: JSON.stringify({ ...data, access_token: token }),
    });
    const result = (await response.json()) as T & { error_code?: string };
    if (!response.ok)
      throw Object.assign(new Error(), { response: { data: { error_code: result.error_code } } });
    return result;
  }
  async getAccounts(token: string) {
    return (await this.call<{ accounts: AccountBase[] }>("accounts/get", token)).accounts;
  }
  async verify(grant: Grant) {
    const { item, status } = await this.call<ItemGetResponse>("item/get", grant.token);
    requireOk(item.item_id === grant.item, 409);
    const product = grant.kind === "bank" ? "transactions" : "investments";
    requireOk((item.billed_products as string[]).includes(product), 412);
    if (item.error?.error_code === "ITEM_LOGIN_REQUIRED") return "reconnect" as const;
    requireOk(!item.error, 409);
    const rows = await this.getAccounts(grant.token);
    checkPinnedAccounts(grant.pins, rows);
    // This is the last successful pull from the institution. A phone sync
    // alone must never advance it. Reuse the Item verification already made.
    const updated = status?.[product]?.last_successful_update;
    const feedUpdatedAt = updated && Number.isFinite(Date.parse(updated))
      ? new Date(updated).toISOString() : null;
    return { rows, feedUpdatedAt };
  }
  transactionsSync(token: string, cursor?: string, accountId?: string) {
    requireOk(accountId);
    return this.call<TransactionsSyncResponse>("transactions/sync", token, {
      cursor,
      count: 500,
      options: { account_id: accountId },
    });
  }
  investmentsHoldings(token: string, ids?: string[]) {
    requireOk(ids?.length === 1);
    return this.call<InvestmentsHoldingsGetResponse>("investments/holdings/get", token, {
      options: { account_ids: ids },
    });
  }
  investmentsTransactions(
    token: string,
    start: string,
    end: string,
    offset: number,
    count = 500,
    ids?: string[],
  ) {
    requireOk(ids?.length === 1);
    return this.call<InvestmentsTransactionsGetResponse>("investments/transactions/get", token, {
      start_date: start,
      end_date: end,
      options: { account_ids: ids, offset, count },
    });
  }
}

export function validateTransfer(data: Transfer, owner: string, expected: number) {
  requireOk(data.owner === owner && data.grants.length === expected, 409);
  const unique = (list: string[]) => requireOk(new Set(list).size === list.length, 409);
  for (const field of ["id", "item", "token"] as const) unique(data.grants.map((g) => g[field]));
  const accounts = data.grants.flatMap((g) => g.pins);
  unique(accounts.map((a) => a.id));
  unique(accounts.map((a) => a.plaidAccountId));
  for (const g of data.grants) requireOk(pinnedKind(g.pins) === g.kind, 409);
}

export async function verifiedImport(data: Transfer, owner: string, expected: number) {
  validateTransfer(data, owner, expected);
  const plaid = new ExistingPlaid(data.keys);
  // Finish verifying the complete set before opening a database transaction.
  const verified = await Promise.all(
    data.grants.map(async (grant) => {
      try {
        return (await plaid.verify(grant)) === "reconnect";
      } catch (error) {
        throw error instanceof Failure ? error : new Failure(plaidCode(error) ? 502 : 422);
      }
    }),
  );
  return {
    transferred: expected,
    accounts: data.grants.reduce((n, g) => n + g.pins.length, 0),
    reconnect: verified.filter(Boolean).length,
  };
}

// JSON numbers can become scientific notation or grow long binary tails
// when Plaid serializes fractional trades. Use the Mac schema's numeric
// scales with PostgreSQL's tie rule. Leave the original JSON tax lots intact.
function investmentNumbers(batch: Awaited<ReturnType<typeof investmentBatch>>) {
  function field(value: string | null, places: number) {
    if (value === null) return null;
    const decimal = new Decimal(value);
    requireOk(decimal.isFinite());
    return decimal.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed();
  }
  batch.account.balance = field(batch.account.balance, 4);
  for (const row of batch.holdings) {
    row.quantity = field(row.quantity, 8);
    row.institutionPrice = field(row.institutionPrice, 6);
    row.value = field(row.value, 4);
    row.costBasis = field(row.costBasis, 4);
    row.security.closePrice = field(row.security.closePrice, 6);
  }
  for (const row of batch.history?.transactions ?? []) {
    row.quantity = field(row.quantity, 8);
    row.amount = field(row.amount, 4);
    row.price = field(row.price, 6);
    row.fees = field(row.fees, 4);
    if (row.security) row.security.closePrice = field(row.security.closePrice, 6);
  }
  return batch;
}

export async function readBatch(plaid: ExistingPlaid, grant: Grant, id: string, cursor: string | null) {
  const pin = grant.pins.find((p) => p.id === id);
  requireOk(pin, 404);
  const deadline = Date.now() + 83000;
  const check = () => requireOk(Date.now() < deadline);
  try {
    const verified = await plaid.verify(grant);
    if (verified === "reconnect") return { state: "reconnect" };
    const selected = verified.rows.find((a) => a.account_id === pin.plaidAccountId);
    requireOk(selected);
    const account = { ...pin, name: selected.name, item: { id: grant.id } };
    if (grant.kind === "brokerage") {
      requireOk(!cursor || z.iso.date().safeParse(cursor).success, 400);
      const response = await investmentBatch(
        new InvestmentReader(plaid),
        grant.token,
        account,
        { through: cursor ?? undefined },
        check,
      );
      return { ...investmentNumbers(response), feedUpdatedAt: verified.feedUpdatedAt };
    }
    const batch = await bankBatch(new TransactionReader(plaid), plaid, grant.token, account, { cursor }, check);
    return { ...batch, feedUpdatedAt: verified.feedUpdatedAt };
  } catch (error) {
    if (plaidCode(error) === "ITEM_LOGIN_REQUIRED") return { state: "reconnect" };
    if (plaidCode(error) === "PRODUCT_NOT_READY") return { state: "preparing" };
    throw error;
  }
}
