import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import type {
  AccountBase,
  TransactionsSyncResponse,
  LinkTokenGetResponse,
} from "plaid";
import postgres from "postgres";
import { z } from "zod";
import { bankBatch } from "../src/local/phone-batches";
import {
  checkTrialAccounts,
  checkPinnedAccounts,
  verifySessionAccounts,
} from "../src/local/plaid-trial";
import { TransactionReader, plaidCode } from "../src/sync/reader";

type Config = { url: string; anon: string; database: string };
type Actor = { owner: string; session: string };
type Keys = { client_id: string; secret: string };
type Pin = {
  id: string;
  plaidAccountId: string;
  type: string;
  subtype: string | null;
};
type Grant = { owner: string; id: string; token: string; pins: Pin[] };
type Row = {
  id: string;
  demo: boolean;
  removing: boolean;
  created_at: Date;
  grant_id: string;
};
const linkToken = z.string().startsWith("link-sandbox-").max(256);
const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("demo") }),
  z.strictObject({ action: z.literal("link") }),
  z.strictObject({
    action: z.literal("exchange"),
    linkToken,
    publicToken: z.string().startsWith("public-sandbox-").max(256),
  }),
  z.strictObject({ action: z.literal("accounts") }),
  z.strictObject({
    action: z.literal("batch"),
    connection: z.uuid(),
    id: z.uuid(),
    cursor: z.string().min(1).max(2048).nullable(),
  }),
  z.strictObject({ action: z.literal("disconnect"), id: z.uuid() }),
]);
const claims = z.object({
  role: z.literal("authenticated"),
  sub: z.uuid(),
  session_id: z.uuid(),
});
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
class Failure extends Error {
  constructor(readonly status: number) {
    super();
  }
}
function requireOk(condition: unknown, status = 503): asserts condition {
  if (!condition) throw new Failure(status);
}
async function identify(req: Request, config: Config): Promise<Actor> {
  const bearer = req.headers.get("authorization") ?? "";
  requireOk(
    /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(bearer) && bearer.length < 16384,
    401,
  );
  // GoTrue verifies this exact token before we use any of its claims.
  const response = await fetch(config.url + "/auth/v1/user", {
    headers: { apikey: config.anon, Authorization: bearer },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  requireOk(response.ok, [401, 403].includes(response.status) ? 401 : 503);
  const user = z
    .object({
      id: z.uuid(),
      email_confirmed_at: z.string().nullish(),
      is_anonymous: z.boolean().optional(),
      factors: z.array(z.object({ status: z.string() })).nullish(),
    })
    .parse(await response.json());
  const { sub, session_id } = claims.parse(
    JSON.parse(Buffer.from(bearer.split(".")[1], "base64url").toString()),
  );
  requireOk(
    sub === user.id && user.email_confirmed_at && !user.is_anonymous,
    401,
  );
  requireOk(!user.factors?.some((f) => f.status === "verified"), 403);
  return { owner: sub, session: session_id };
}

// This adapter has no production endpoint or environment switch. Provider
// credentials never come from the client, including during disconnect.
class PlaidSandbox {
  readonly trial = true;
  constructor(private keys: Keys) {}
  async call<T>(path: string, body: Record<string, unknown>): Promise<T> {
    if ("access_token" in body)
      requireOk(String(body.access_token).startsWith("access-sandbox-"));
    const response = await fetch("https://sandbox.plaid.com/" + path, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(16000),
      headers: {
        "Content-Type": "application/json",
        "PLAID-CLIENT-ID": this.keys.client_id,
        "PLAID-SECRET": this.keys.secret,
      },
      body: JSON.stringify(body),
    });
    const data = (await response.json()) as T & { error_code?: string };
    if (!response.ok)
      throw Object.assign(new Error(), {
        response: { data: { error_code: data.error_code } },
      });
    return data;
  }
  async getAccounts(token: string) {
    return (
      await this.call<{ accounts: AccountBase[] }>("accounts/get", {
        access_token: token,
      })
    ).accounts;
  }
  transactionsSync(token: string, cursor?: string, accountId?: string) {
    requireOk(accountId);
    return this.call<TransactionsSyncResponse>("transactions/sync", {
      access_token: token,
      cursor,
      options: { account_id: accountId },
      count: 500,
    });
  }
  async remove(token: string) {
    try {
      await this.call("item/remove", { access_token: token });
    } catch (e) {
      if (plaidCode(e) !== "ITEM_NOT_FOUND") throw e;
    }
  }
}

class Connections {
  constructor(
    private db: postgres.Sql,
    private actor: Actor,
    private plaid: PlaidSandbox,
  ) {}
  async rows() {
    return this.db<
      Row[]
    >`select id,demo,removing,created_at,grant_id from fin_sandbox.connections
      where owner=${this.actor.owner} order by created_at`;
  }
  async read(id: string, removing = false) {
    const { owner } = this.actor;
    const [row] = await this
      .db`select v.decrypted_secret as secret from fin_sandbox.connections c
      join vault.decrypted_secrets v on v.id=c.grant_id
      where c.owner=${owner} and c.id=${id} and c.removing=${removing}`;
    requireOk(row, 404);
    const grant: Grant = JSON.parse(row.secret);
    requireOk(
      grant.owner === owner &&
        grant.id === id &&
        grant.token.startsWith("access-sandbox-"),
    );
    return grant;
  }
  async link() {
    const { owner, session } = this.actor;
    const result = await this.plaid.call<{ link_token: string }>(
      "link/token/create",
      {
        user: { client_user_id: owner },
        client_name: "Fin",
        language: "en",
        country_codes: ["US"],
        products: ["transactions"],
        transactions: { days_requested: 90 },
        account_filters: {
          depository: { account_subtypes: ["checking", "savings"] },
          credit: { account_subtypes: ["credit card"] },
        },
      },
    );
    const token = linkToken.parse(result.link_token);
    await this
      .db`insert into fin_sandbox.handoffs(owner,session_id,digest,expires_at)
      values(${owner},${session},${digest(token)},now()+interval '20 minutes')
      on conflict(owner) do update set session_id=excluded.session_id,digest=excluded.digest,expires_at=excluded.expires_at`;
    return { linkToken: token };
  }
  async exchange(link: string, publicToken: string) {
    const { owner, session } = this.actor;
    const [attempt] = await this
      .db`delete from fin_sandbox.handoffs where owner=${owner} and session_id=${session}
      and digest=${digest(link)} and expires_at>now() returning owner`;
    requireOk(attempt, 409);
    const result = await this.plaid.call<LinkTokenGetResponse>(
      "link/token/get",
      { link_token: link },
    );
    const added = result.link_sessions?.[0]?.results?.item_add_results;
    requireOk(
      result.link_token === link &&
        result.link_sessions?.length === 1 &&
        added?.length === 1 &&
        added[0].public_token === publicToken,
      409,
    );
    return this.save(
      publicToken,
      verifySessionAccounts("bank", added[0].accounts),
    );
  }
  async demo() {
    const existing = (await this.rows()).find((c) => c.demo);
    if (existing) {
      requireOk(!existing.removing, 409);
      return { id: existing.id };
    }
    const result = await this.plaid.call<{ public_token: string }>(
      "sandbox/public_token/create",
      {
        institution_id: "ins_109508",
        initial_products: ["transactions"],
      },
    );
    return this.save(result.public_token);
  }
  private async save(publicToken: string, selection?: string[]) {
    requireOk(publicToken.startsWith("public-sandbox-"));
    const { owner, session } = this.actor;
    const { access_token: token } = await this.plaid.call<{
      access_token: string;
    }>("item/public_token/exchange", { public_token: publicToken });
    requireOk(token.startsWith("access-sandbox-"));
    const id = randomUUID();
    try {
      const rows = await this.plaid.getAccounts(token);
      // The one-tap Sandbox fixture also generates loans and investments.
      // Its only requested account is checking. Never trim a Link selection.
      const accounts = selection
        ? rows
        : rows.filter(
            (r) => r.type === "depository" && r.subtype === "checking",
          );
      if (!selection) requireOk(accounts.length === 1);
      checkTrialAccounts(
        "bank",
        accounts,
        selection ?? accounts.map((a) => a.account_id),
      );
      const pins = accounts.map((a) => ({
        id: randomUUID(),
        plaidAccountId: a.account_id,
        type: a.type,
        subtype: a.subtype ?? null,
      }));
      const secret = JSON.stringify({ id, owner, token, pins } satisfies Grant);
      // A single statement rolls back Vault writes on a duplicate or failed insert.
      const [saved] = await this
        .db`insert into fin_sandbox.connections(id,owner,grant_id,demo)
        select ${id},${owner},vault.create_secret(${secret}::text),${!selection}
        where exists(select from auth.sessions where id=${session} and user_id=${owner})
        returning id`;
      requireOk(saved, 401);
      return { id };
    } catch (e) {
      // Never revoke a committed Item on an ambiguous database response.
      const [committed] = await this
        .db`select id from fin_sandbox.connections where owner=${owner} and id=${id}`;
      if (committed) return { id };
      await this.plaid.remove(token);
      if (!selection) {
        const duplicate = (await this.rows()).find(
          (c) => c.demo && !c.removing,
        );
        if (duplicate) return { id: duplicate.id };
      }
      throw e;
    }
  }

  async accounts() {
    const accounts = [];
    const issues: string[] = [];
    for (const row of await this.rows()) {
      if (row.removing) continue;
      try {
        const { token, pins } = await this.read(row.id);
        const all = await this.plaid.getAccounts(token);
        const rows = row.demo
          ? all.filter((a) =>
              pins.some((p) => p.plaidAccountId === a.account_id),
            )
          : all;
        checkPinnedAccounts(pins, rows);
        for (const a of rows) {
          const pin = pins.find((p) => p.plaidAccountId === a.account_id)!;
          accounts.push({
            id: pin.id,
            connection: row.id,
            name: a.name,
            type: a.type,
            mask: a.mask,
            subtype: a.subtype,
            institution: "Plaid Sandbox · " + row.id.slice(-6),
            metadata: JSON.stringify({ createdAt: row.created_at, days: 90 }),
          });
        }
      } catch (e) {
        issues.push(
          (plaidCode(e) === "ITEM_LOGIN_REQUIRED" ? "Reconnect " : "Check ") +
            "test bank " +
            row.id.slice(-6),
        );
      }
    }
    return { accounts, issues };
  }
  async batch(connection: string, id: string, cursor: string | null) {
    const { token, pins } = await this.read(connection);
    const pin = pins.find((p) => p.id === id);
    requireOk(pin, 404);
    try {
      const account = {
        ...pin,
        name: "Sandbox account",
        item: { id: connection },
      };
      const result = await bankBatch(
        new TransactionReader(this.plaid),
        this.plaid,
        token,
        account,
        { cursor },
        () => {},
      );
      const [current] = await this.db`select id from fin_sandbox.connections
        where owner=${this.actor.owner} and id=${connection} and not removing`;
      requireOk(current, 404);
      return result;
    } catch (e) {
      if (plaidCode(e) === "PRODUCT_NOT_READY") return { state: "preparing" };
      if (plaidCode(e) === "ITEM_LOGIN_REQUIRED") return { state: "reconnect" };
      throw e;
    }
  }
  async disconnect(id: string) {
    const { owner } = this.actor;
    const [row] = await this
      .db`update fin_sandbox.connections set removing=true where id=${id} and owner=${owner}
      returning grant_id`;
    requireOk(row, 404);
    const { token } = await this.read(id, true);
    await this.plaid.remove(token);
    await this
      .db`with removed as (delete from fin_sandbox.connections where owner=${owner} and id=${id}
      and removing and grant_id=${row.grant_id} returning grant_id)
      delete from vault.secrets where id in(select grant_id from removed)`;
    return { disconnected: true };
  }
}

export function sandbox(config: Config): (req: Request) => Promise<Response> {
  const db = postgres(config.database, {
    max: 1,
    prepare: false,
    idle_timeout: 5,
    connect_timeout: 10,
  });
  async function active({ owner, session }: Actor) {
    const [current] =
      await db`select id from auth.sessions where id=${session} and user_id=${owner}
      and (not_after is null or not_after>now())`;
    requireOk(current, 401);
  }
  async function perform(req: Request) {
    requireOk(req.method === "POST", 405);
    requireOk(Number(req.headers.get("content-length")) <= 8192, 413);
    const identity = await identify(req, config);
    const body = await req.text();
    requireOk(body.length <= 8192, 413);
    let raw: unknown;
    try {
      raw = JSON.parse(body);
    } catch {
      throw new Failure(400);
    }
    const parsed = action.safeParse(raw);
    requireOk(parsed.success, 400);
    const input = parsed.data;
    await active(identity);
    const { owner } = identity;
    const [limit] =
      await db`insert into fin_sandbox.limits as l(owner,calls) values(${owner},1)
      on conflict(owner) do update set
        calls=case when l.started_at<now()-interval '1 minute' then 1 else l.calls+1 end,
        started_at=case when l.started_at<now()-interval '1 minute' then now() else l.started_at end
      returning calls`;
    requireOk(limit.calls <= 90, 429);
    const [configRow] =
      await db`select decrypted_secret from vault.decrypted_secrets where name='fin_sandbox_plaid_v1'`;
    requireOk(configRow);
    const banks = new Connections(
      db,
      identity,
      new PlaidSandbox(JSON.parse(configRow.decrypted_secret)),
    );
    const run = async () => {
      switch (input.action) {
        case "status":
          return {
            realm: "sandbox",
            connections: (await banks.rows()).map(({ id, demo, removing }) => ({
              id,
              demo,
              removing,
            })),
          };
        case "demo":
          return banks.demo();
        case "link":
          return banks.link();
        case "exchange":
          return banks.exchange(input.linkToken, input.publicToken);
        case "accounts":
          return banks.accounts();
        case "batch":
          return banks.batch(input.connection, input.id, input.cursor);
        case "disconnect":
          return banks.disconnect(input.id);
      }
    };
    const result = await run();
    await active(identity);
    return result;
  }
  return async (req: Request) => {
    const headers = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    try {
      return Response.json(await perform(req), { headers });
    } catch (error) {
      // Provider responses, database errors and request bodies must never
      // reach the client or the function log.
      const status = error instanceof Failure ? error.status : 503;
      return Response.json(
        { error: "sandbox_unavailable" },
        { status, headers },
      );
    }
  };
}
