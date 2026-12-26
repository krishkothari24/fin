import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  frontierModels,
  type AiMode,
  type AiReceipt,
  type AiRoute,
  type ChatPlan,
  type ChatScope,
  type FrontierModel,
} from "@fin/shared";
import { z } from "zod";
import type { AuthUser } from "../auth/supabase-jwt.guard";
import { HostedAi } from "./hosted-ai";
import { LocalSessions } from "../local/local-session";
import { blocked, sensitive } from "./language";
import { interpret } from "./planner";

// One API host, two fixed paths. No user-provided endpoint, redirects, tools,
// web access, file uploads, provider-side history or raw provider diagnostics.
import {base,FrontierTurn,type QueryTurn} from "./turn";
export * from "./turn";
type Choice = Pick<AiReceipt, "model" | "reason">;
export function choose(mode: AiMode, q: string, scope: ChatScope, previous?: ChatPlan): Choice {
  if (mode === "local") return { reason: "local" };
  if (sensitive(q)) return { reason: "sensitive" };
  if (blocked(q, scope)) return { reason: "blocked" };
  if (mode !== "auto") return { model: mode, reason: "manual" };
  const local = interpret(q, scope, previous);
  if (local.explain) return { reason: "simple" };
  if (
    /\b(compare|vs\.?|versus|trade.?offs?|alternatives?|prioriti[sz]e|strateg\w*|(?:and|then|plus) (?:also |can |how |what |is |which |show |model |compare )|tax impact|tax loss|tax.loss harvesting|stress test|if i (?:sell|sold))\b|[?;]\s*\w/i.test(
      q,
    ) ||
    ["capacity", "optimize", "taxScenario", "payoff"].includes(local.tool) ||
    q.length > 165
  )
    return {
      model:
        ["capacity", "optimize", "taxScenario", "payoff"].includes(local.tool) ||
        q.length > 165 ||
        /\b(?:strateg\w*|tax|trade.?offs?|prioriti[sz]e|alternatives?)\b|[?;]\s*\w/i.test(q)
          ? "sol"
          : "terra",
      reason: "complex",
    };
  if (
    local.tool === "help" ||
    local.clarify ||
    /^(?:why|how come|could|any idea|what if|explain|should|would|help me|is it|is there|can you|tell me why|anything)\b/i.test(
      q,
    ) ||
    (local.tool === "transactions" &&
      !local.term &&
      !local.time &&
      !local.start &&
      !local.amount &&
      !local.category) ||
    q.length > 80
  )
    return { model: "luna", reason: "ambiguous" };
  return { reason: "simple" };
}

@Injectable()
export class Frontier {
  constructor(
    private readonly local: LocalSessions,
    private readonly config: ConfigService,
    private readonly hosted: HostedAi,
  ) {}
  async turn(user: AuthUser, route: AiRoute | undefined, q: string, scope: ChatScope, previous?: ChatPlan):Promise<QueryTurn|undefined> {
    if (!route || route.mode === "local") return;
    const device = this.config.get("FIN_LOCAL_DIR") ? this.local.ai : this.hosted;
    try {
      const permission = await device.authorize(user, route);
      if (permission && this.config.get("FIN_AI") !== "off")
        return new FrontierTurn(
          device,
          user,
          route,
          choose(permission.mode, q, scope, previous),
          permission.shareMetrics,
        );
    } catch {
      /* No device credential in hosted, sample or expired sessions. */
    }
    return new FrontierTurn(device, user, route, { reason: "stale" }, false);
  }
  async check(user: AuthUser) {
    const key = this.local.ai.checkKey(user);
    if (this.config.get("FIN_AI") === "off")
      throw new BadRequestException("Network AI is disabled for this launcher.");
    let r: Response;
    try {
      r = await fetch(base + "/models", {
        redirect: "error",
        cache: "no-store",
        headers: { Authorization: "Bearer " + key },
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new ServiceUnavailableException("Could not reach OpenAI. Your local analysis still works.");
    }
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      throw new BadRequestException(
        r.status === 401
          ? "The project key was rejected. Replace it in Settings."
          : "The project could not list models. Check model permissions or try again later.",
      );
    }
    try {
      const result = z.object({ data: z.array(z.object({ id: z.string() })) }).parse(await r.json());
      return {
        available: (Object.keys(frontierModels) as FrontierModel[]).filter((m) =>
          result.data.some((d) => d.id === frontierModels[m].id),
        ),
      };
    } catch {
      throw new ServiceUnavailableException("The model list was unavailable.");
    }
  }
}
