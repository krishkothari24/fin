import {Buffer} from "node:buffer";
import {frontierModels,type AiReceipt,type AiRoute,type ChatPlan,type ChatScope,type FrontierModel} from "@fin/shared";
import { z } from "zod";
import type { AuthUser } from "../auth/supabase-jwt.guard";
import {dollars} from "./usage";
import { blocked, sensitive } from "./language";
import { modelMessages, decomposition, validDecomposition } from "./protocol";
import { today } from "../calendar";
type Choice = Pick<AiReceipt, "model" | "reason">;
export const base = "https://api.openai.com/v1";
const response = z.object({
  status: z.string(),
  id: z.string().regex(/^resp_[a-zA-Z0-9_-]{1,200}$/).optional(),
  model: z.string(),
  output: z.array(z.unknown()),
  usage: z.object({ input_tokens: z.int().min(0).max(1000000), output_tokens: z.int().min(0).max(200000) }),
});
const message = z.object({
  type: z.literal("message"),
  role: z.literal("assistant"),
  content: z.array(z.object({ type: z.literal("output_text"), text: z.string().max(24000) })).length(1),
});
export { decomposition, type Decomposition } from "./protocol";
export interface Meter {
  reserve(user:AuthUser,route:AiRoute,nanos:number):Promise<Hold|undefined>|Hold|undefined;
}
interface Hold {
  key:string;
  settle(nanos:number,usage?:{input:number;output:number;providerId?:string}):Promise<void>|void;
}
export function price(model: FrontierModel, input: number, output: number) {
  const rates = frontierModels[model];
  // A dollar is one billion nanodollars. Rates are per million tokens.
  return Math.ceil(input * (rates.input * 1000) + output * (rates.output * 1000));
}

export { sensitive } from "./language";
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
    private readonly device: Meter,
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
    if(!validDecomposition(proposal,question,scope)){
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
    let hold: Hold|undefined;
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
    const settle = async (nanos: number,providerId?:string) => {
      try {
        await hold!.settle(nanos,{input:this.receipt.inputTokens,output:this.receipt.outputTokens,providerId});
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
      await settle(price(model, usage.input_tokens, usage.output_tokens),data.data.id);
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

export type QueryTurn = Pick<FrontierTurn,"plan"|"model"|"receipt"|"shareMetrics"|"infer">;
