import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { z } from "zod";

export type Config = { url: string; anon: string; database: string };
export type Actor = { owner: string; session: string };
const claims = z.object({
  role: z.literal("authenticated"),
  sub: z.uuid(),
  session_id: z.uuid(),
});
export const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export class Failure extends Error {
  constructor(readonly status: number) {
    super();
  }
}
export function requireOk(condition: unknown, status = 503): asserts condition {
  if (!condition) throw new Failure(status);
}
export async function identify(req: Request, config: Config): Promise<Actor> {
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
