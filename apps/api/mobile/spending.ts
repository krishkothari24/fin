import postgres from "postgres";
import { type Config, Failure, identify, requireOk } from "./auth-edge";

export function spending(config: Config): (req: Request) => Promise<Response> {
  const db = postgres(config.database, { max: 1, prepare: false, idle_timeout: 5, connect_timeout: 10 });
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  // Plaid Pay-as-you-go, USD cents per Item per month. The brokerage
  // rate includes holdings and investment transactions.
  const rates = { bank: 30, brokerage: 35 };

  return async (req) => {
    try {
      requireOk(req.method === "POST", 405);
      const { owner, session } = await identify(req, config);
      const [report] = await db<{ connections: { id: string | null; kind: "bank" | "brokerage" }[] }[]>`
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', case when c.owner = ${owner} then c.id end, 'kind', c.kind
        ) order by c.kind, c.id) filter (where c.id is not null), '[]'::jsonb) as connections
        from auth.sessions s
        left join fin_live.connections c on true
        where s.id = ${session} and s.user_id = ${owner}
          and (s.not_after is null or s.not_after > now())
          and exists (select 1 from vault.decrypted_secrets
            where name = 'fin_spending_owner_v1' and decrypted_secret = ${owner})
        group by s.id`;
      requireOk(report, 403);
      const connections = report.connections.map((item) => ({ ...item, monthlyCents: rates[item.kind] }));
      return Response.json({
        connections,
        monthlyCents: connections.reduce((sum, item) => sum + item.monthlyCents, 0),
      }, { headers });
    } catch (error) {
      return Response.json({ error: "spending_unavailable" }, {
        status: error instanceof Failure ? error.status : 503,
        headers,
      });
    }
  };
}
