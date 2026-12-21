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
import { AiDevice, dollars } from "../local/ai-device";
import { blocked, allowed, sensitive } from "./language";
import { interpret } from "./planner";
import { modelMessages, proposalSchema } from "./protocol";
import { today } from "../calendar";

// One API host, two fixed paths. No user-provided endpoint, redirects, tools,
// web access, file uploads, provider-side history or raw provider diagnostics.
const base = "https://api.openai.com/v1";
const response = z.object({
  status: z.string(),
  model: z.string(),
  output: z.array(z.unknown()),
  usage: z.object({ input_tokens: z.int().min(0).max(1000000), output_tokens: z.int().min(0).max(200000) }),
});
const message = z.object({
  type: z.literal("message"),
  role: z.literal("assistant"),
  content: z.array(z.object({ type: z.literal("output_text"), text: z.string().max(24000) })).length(1),
});
const split = proposalSchema
  .omit({ also: true })
  .extend({ phrase: z.string().min(2).max(600) })
  .strict();
export const decomposition = proposalSchema.extend({ parts: z.array(split).max(5) }).strict();
export type Decomposition = z.infer<typeof decomposition>;
export function price(model: FrontierModel, input: number, output: number) {
  const rates = frontierModels[model];
  // A dollar is one billion nanodollars. Rates are per million tokens.
  return Math.ceil(input * (rates.input * 1000) + output * (rates.output * 1000));
}

export { sensitive } from "./language";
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

// Remote strict mode accepts a subset of JSON Schema. Limit the schema to
// the common subset, then validate every length, bound and enum again locally.
export function remoteSchema(schema: z.ZodType) {
  const full = z.toJSONSchema(schema);
  return JSON.parse(
    JSON.stringify(full, (key, value) =>
      ["$schema", "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems"].includes(key)
        ? undefined
        : value,
    ),
  );
}

export class FrontierTurn {
  private spent = 0;
  private pending = 0;
  readonly receipt: AiReceipt;
  constructor(
    private readonly device: AiDevice | HostedAi,
    private readonly user: AuthUser,
    private readonly route: AiRoute,
    choice: Choice,
    readonly shareMetrics: boolean,
  ) {
    this.receipt = {
      ...choice,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedUsd: "0.00",
      reservedUsd: "0.00",
      metricsSent: false,
    };
  }
  get model() {
    return this.receipt.model;
  }
  async plan(question: string, scope: ChatScope, previous?: ChatPlan) {
    if (!this.model || sensitive(question) || blocked(question, scope)) return;
    const input = modelMessages(question, scope, today(), previous ? { tool: previous.tool } : undefined);
    input.system +=
      "\nUse parts=[] for a single task or a comparison of two periods, accounts or symbols. For multiple distinct tasks, decompose into at most five read-only operations. Every phrase must be a contiguous, verbatim substring of the current question supporting that task. No outside data. A current holding and a performance return are different. Assume no missing amounts or accounts. Never create orders.";
    const proposal = await this.infer(decomposition, input, "plan");
    if (!proposal) return;
    const ok = (part: { tool: ChatPlan["tool"]; start: string; end: string }) =>
      allowed(part.tool, scope) &&
      ((!part.start && !part.end) ||
        (z.iso.date().safeParse(part.start).success &&
          z.iso.date().safeParse(part.end).success &&
          part.start >= "1900-01-01" &&
          part.start <= part.end));
    if (
      !ok(proposal) ||
      proposal.also.some((t) => !allowed(t, scope)) ||
      proposal.parts.some((p) => !ok(p) || !question.includes(p.phrase) || blocked(p.phrase, scope))
    ) {
      this.receipt.error = "format";
      return;
    }
    return proposal;
  }
  async infer<T extends z.ZodType>(
    schema: T,
    input: { system: string; message: string },
    purpose: "plan" | "findings",
  ): Promise<z.infer<T> | undefined> {
    const model = this.model;
    if (
      !model ||
      this.receipt.error ||
      (purpose === "findings" && !this.shareMetrics) ||
      this.receipt.calls >= 2
    )
      return;
    const maxOutput = model === "sol" ? (purpose === "plan" ? 2600 : 1400) : purpose === "plan" ? 1200 : 400;
    const body = JSON.stringify({
      model: frontierModels[model].id,
      store: false,
      service_tier: "default",
      max_output_tokens: maxOutput,
      reasoning: { effort: model === "sol" ? "low" : "none" },
      instructions: input.system,
      input: input.message,
      text: {
        format: { type: "json_schema", name: "fin_" + purpose, strict: true, schema: remoteSchema(schema) },
      },
    });
    // Reserve conservatively using UTF-8 bytes plus framing headroom. Monthly
    // estimates cover this app only and cannot cap an external account.
    const reserve = price(model, Buffer.byteLength(body) + 1024, maxOutput);
    let hold: Awaited<ReturnType<(AiDevice | HostedAi)["reserve"]>>;
    try {
      hold = await this.device.reserve(this.user, this.route, reserve);
    } catch {
      this.receipt.error = "storage";
      return;
    }
    if (!hold) {
      this.receipt.error = "limit";
      return;
    }
    this.pending += reserve;
    this.receipt.calls++;
    if (purpose === "findings") this.receipt.metricsSent = true;
    const settle = async (nanos: number) => {
      try {
        await hold!.settle(nanos);
        this.pending -= reserve;
        this.spent += nanos;
      } catch {
        this.receipt.error = "storage";
      }
    };
    try {
      const r = await fetch(base + "/responses", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
        cache: "no-store",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + hold.key },
        body,
      });
      if (!r.ok) {
        this.receipt.error =
          r.status === 401
            ? "credentials"
            : r.status === 403 || r.status === 404
              ? "access"
              : r.status === 429
                ? "rate"
                : "provider";
        if (r.status >= 400 && r.status < 500 && r.status !== 408) await settle(0);
        await r.body?.cancel().catch(() => {});
        return;
      }
      const data = response.safeParse(await r.json());
      if (!data.success) {
        this.receipt.error = "format";
        return;
      }
      const { model: actual, output, status, usage } = data.data;
      this.receipt.inputTokens += usage.input_tokens;
      this.receipt.outputTokens += usage.output_tokens;
      await settle(price(model, usage.input_tokens, usage.output_tokens));
      const id = frontierModels[model].id;
      if (status !== "completed" || (actual !== id && !actual.startsWith(id + "-")) || this.receipt.error) {
        this.receipt.error ??= "format";
        return;
      }
      const payloads = output.filter((o) => (o as { type?: string } | null)?.type !== "reasoning");
      const reply = message.safeParse(payloads[0]);
      if (!reply.success || payloads.length !== 1) {
        this.receipt.error = "format";
        return;
      }
      let value: unknown;
      try {
        value = JSON.parse(reply.data.content[0].text);
      } catch {
        this.receipt.error = "format";
        return;
      }
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        this.receipt.error = "format";
        return;
      }
      return parsed.data;
    } catch (e) {
      this.receipt.error =
        e instanceof Error && ["AbortError", "TimeoutError"].includes(e.name) ? "timeout" : "provider";
      return;
    } finally {
      this.receipt.estimatedUsd = dollars(this.spent);
      this.receipt.reservedUsd = dollars(this.pending);
    }
  }
}

@Injectable()
export class Frontier {
  constructor(
    private readonly local: LocalSessions,
    private readonly config: ConfigService,
    private readonly hosted: HostedAi,
  ) {}
  async turn(user: AuthUser, route: AiRoute | undefined, q: string, scope: ChatScope, previous?: ChatPlan) {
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
