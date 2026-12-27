import postgres from "postgres";
import { z } from "zod";
import { type Config, type Actor, Failure, digest, identify, requireOk } from "./auth-edge";
import {
  ExistingPlaid,
  grantSchema,
  keysSchema,
  readBatch,
  transferSchema,
  verifiedImport,
} from "./production";

const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("accounts") }),
  z.strictObject({
    action: z.literal("batch"),
    connection: z.uuid(),
    id: z.uuid(),
    cursor: z.string().min(1).max(2048).nullable(),
  }),
]);

async function parse(req: Request, max: number) {
  requireOk(Number(req.headers.get("content-length")) <= max, 413);
  const body = await req.text();
  requireOk(body.length <= max, 413);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Failure(400);
  }
}

// One private, short-lived Mac capability. It can only submit an existing
// set for a pre-approved owner. It cannot fetch data or authorize new Items.
async function adopt(db: postgres.Sql, req: Request, proof: string) {
  const verifier = digest(proof);
  const [intent] = await db`select i.owner,i.expected from fin_live.imports i
    join auth.users u on u.id=i.owner where i.verifier=${verifier} and i.expires_at>now()
    and i.imported_at is null and u.deleted_at is null and u.email_confirmed_at is not null
    and exists(select from auth.identities where user_id=i.owner and provider='google')
    and exists(select from auth.sessions where user_id=i.owner and (not_after is null or not_after>now()))`;
  requireOk(intent, 403);
  const parsed = transferSchema.safeParse(await parse(req, 128_000));
  requireOk(parsed.success, 400);
  const data = parsed.data;
  const result = await verifiedImport(data, intent.owner, intent.expected);
  const { owner } = data;
  await db.begin(async (tx) => {
    // A single transaction consumes the verifier and seals every grant.
    // No provider requests, plaintext interpolation or logging in this block.
    const sql = tx as unknown as postgres.Sql;
    const [locked] = await sql`select owner from fin_live.imports where owner=${owner}
      and verifier=${verifier} and expires_at>now() and imported_at is null and expected=${data.grants.length}
      and not exists(select from fin_sandbox.connections where owner=${owner})
      and exists(select from auth.sessions where user_id=${owner} and (not_after is null or not_after>now()))
      for update`;
    requireOk(locked, 409);
    const config = JSON.stringify({ owner, keys: data.keys });
    await sql`update fin_live.imports set verifier=null,imported_at=now(),key_id=vault.create_secret(${config}::text) where owner=${owner}`;
    for (const grant of data.grants) {
      const secret = JSON.stringify({ owner, grant });
      await sql`insert into fin_live.connections(id,owner,item_digest,grant_id,kind)
        values(${grant.id},${owner},${digest(grant.item)},vault.create_secret(${secret}::text),${grant.kind})`;
    }
  });
  return result;
}

export function live(config: Config): (req: Request) => Promise<Response> {
  const db = postgres(config.database, { max: 1, prepare: false, idle_timeout: 5, connect_timeout: 10 });
  async function active({ session, owner }: Actor) {
    const [ok] = await db`select id from auth.sessions where id=${session} and user_id=${owner}
      and (not_after is null or not_after>now())`;
    requireOk(ok, 401);
  }
  async function read(req: Request) {
    const actor = await identify(req, config);
    const { owner } = actor;
    const parsed = action.safeParse(await parse(req, 8192));
    requireOk(parsed.success, 400);
    const input = parsed.data;
    await active(actor);
    const [member] = await db`select expected,key_id from fin_live.imports
      where owner=${owner} and imported_at is not null`;
    if (!member) {
      requireOk(input.action === "status", 403);
      return { realm: "sandbox" };
    }
    const [usage] = await db`insert into fin_live.limits as r(owner,calls) values(${owner},1)
      on conflict(owner) do update set
      calls=case when r.started_at<now()-interval '1 minute' then 1 else r.calls+1 end,
      started_at=case when r.started_at<now()-interval '1 minute' then now() else r.started_at end
      returning calls`;
    requireOk(usage.calls <= 120, 429);
    if (input.action === "status") {
      const connections = await db`select id,kind from fin_live.connections where owner=${owner} order by id`;
      requireOk(connections.length === member.expected);
      return { realm: "production", connections };
    }
    // Never resolve another user's grant, even if a local identifier is known.
    const target = input.action === "batch" ? input.connection : null;
    const rows = await db`select c.id,c.kind,c.item_digest,v.decrypted_secret as secret
      from fin_live.connections c join vault.decrypted_secrets v on v.id=c.grant_id
      where c.owner=${owner} and (${target}::uuid is null or c.id=${target}) order by c.id`;
    const grants = rows.map((row) => {
      const bound = JSON.parse(row.secret);
      const g = grantSchema.parse(bound.grant);
      requireOk(
        bound.owner === owner && row.id === g.id && row.kind === g.kind && row.item_digest === digest(g.item),
      );
      return g;
    });
    if (input.action === "accounts") {
      requireOk(grants.length === member.expected);
      return {
        accounts: grants.flatMap((g) =>
          g.pins.map((p) => ({
            id: p.id,
            type: p.type,
            subtype: p.subtype,
            connection: g.id,
            requireExisting: true,
            name: g.kind === "bank" ? "Bank account" : "Investment account",
          })),
        ),
      };
    }
    const grant = grants[0];
    requireOk(grant && grant.id === input.connection && grants.length === 1, 404);
    const [record] = await db`select v.decrypted_secret as secret from fin_live.imports i
      join vault.decrypted_secrets v on v.id=i.key_id where i.owner=${owner} and i.key_id=${member.key_id}`;
    const bound = JSON.parse(record.secret);
    requireOk(bound.owner === owner);
    const result = await readBatch(
      new ExistingPlaid(keysSchema.parse(bound.keys)),
      grant,
      input.id,
      input.cursor,
    );
    await active(actor);
    const [current] = await db`select id from fin_live.connections where owner=${owner} and id=${grant.id}`;
    requireOk(current, 404);
    return result;
  }
  return async (req: Request) => {
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    try {
      requireOk(req.method === "POST", 405);
      const proof = /^Bearer (fin-move-[a-f0-9]{64})$/.exec(req.headers.get("authorization") ?? "")?.[1];
      const response = proof ? await adopt(db, req, proof) : await read(req);
      return Response.json(response, { headers });
    } catch (e) {
      const status = e instanceof Failure ? e.status : 503;
      return Response.json({ error: "connection_unavailable" }, { status, headers });
    }
  };
}
