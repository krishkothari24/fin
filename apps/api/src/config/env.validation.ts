import { hostedIssues } from "./hosted-settings";
import { z } from "zod";

/**
 * Environment schema. Secrets are optional so the app boots for local dev /
 * health checks without them; the services that actually need a secret throw a
 * clear error if it's missing when used.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),

  FIN_LOCAL_DIR: z.string().min(1).optional(),
  FIN_LOCAL_PLAID: z.enum(["sandbox", "production"]).optional(),
  FIN_LOCAL_TRIAL: z.literal("guided").optional(),
  FIN_TRIAL_CODE_HASH: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  FIN_TRIAL_USER_ID: z.uuid().optional(),
  OLLAMA_MODEL: z
    .string()
    .regex(/^[a-zA-Z0-9_.:-]+$/)
    .refine((name) => !/cloud/i.test(name))
    .optional(),
  OLLAMA_PORT: z.coerce.number().int().min(1).max(65535).default(11434),
  DATABASE_URL: z.string().optional(),
  DIRECT_URL: z.string().optional(),
  QUEUE_DATABASE_URL: z.string().optional(),
  FIN_BANK_SYNC: z.enum(["on", "off"]).default("on"),
  FIN_PROCESS_ROLE: z.enum(["api", "worker"]).optional(),
  FIN_MEMBER_IDS: z.string().optional(),
  FIN_AI_BUDGET_CENTS: z.coerce.number().int().min(1).max(5000).default(200),
  OPENAI_API_KEY: z.string().optional(),

  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().optional(),

  PLAID_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  PLAID_CLIENT_ID: z.string().optional(),
  PLAID_SECRET: z.string().optional(),
  PLAID_REDIRECT_URI: z.string().url().optional(),
  PLAID_WEBHOOK_URL: z.string().url().optional(),

  ENCRYPTION_KEY: z.string().optional(),

  // --- Phase 6: hardening / prod readiness ---
  // Error monitoring. Unset -> Sentry stays off (no-op); set it in prod.
  SENTRY_DSN: z.string().url().optional(),
  // Comma-separated browser origins allowed to call the API (the future web app).
  // Unset -> CORS disabled (server-to-server only). e.g. "https://app.example.com".
  CORS_ORIGINS: z.string().optional(),
  // Rate limiting (in-memory, per-instance). TTL is the window in seconds; the
  // limit is the global per-IP budget. Plaid-triggering endpoints (link-token /
  // exchange) carry their own tighter fixed cap via @Throttle in the controller.
  RATE_LIMIT_TTL: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_LIMIT: z.coerce.number().int().positive().default(120),
  // Behind a proxy/load balancer (Render, etc.) trust N hops so client IPs
  // (used for rate-limit keys) are the real caller, not the proxy.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Structured logs as JSON (prod) vs. pretty single lines (dev). Unset -> follow
  // NODE_ENV. (transform before optional so an absent value stays undefined.)
  LOG_JSON: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

export type Env = z.infer<typeof envSchema>;

// Constrain both the network destination and the login. No URL options
// may change the host, schema or role used by the database driver.
function trialDatabase(value: string | undefined, role: string, port: number) {
  if (!value || ![4397, 4398].includes(port)) return false;
  return new RegExp(
    "^postgresql://" +
      role +
      ":[0-9a-f]{64}@127[.]0[.]0[.]1:" +
      (port === 4397 ? "55449" : "55450") +
      "/postgres$",
  ).test(value);
}

/** @nestjs/config `validate` hook. Blank env vars ("") are treated as unset. */
export function validateEnv(config: Record<string, unknown>): Env {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    cleaned[key] = value === "" ? undefined : value;
  }
  if (cleaned.NODE_ENV === "production") {
    const issues = hostedIssues(cleaned);
    if (issues.length) throw Error(issues.join("\n"));
  }
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment variables:\n${details}`);
  }
  const env = parsed.data;
  if (
    (env.FIN_LOCAL_TRIAL || env.FIN_TRIAL_CODE_HASH || env.FIN_TRIAL_USER_ID) &&
    (!env.FIN_LOCAL_TRIAL ||
      !env.FIN_TRIAL_CODE_HASH ||
      !env.FIN_TRIAL_USER_ID ||
      env.FIN_LOCAL_PLAID !== "production" ||
      env.FIN_BANK_SYNC !== "on" ||
      cleaned.FIN_AI !== "off" ||
      env.OLLAMA_MODEL ||
      !trialDatabase(env.DATABASE_URL, "app_runtime", env.PORT) ||
      !trialDatabase(env.DIRECT_URL, "fin_worker", env.PORT) ||
      !env.ENCRYPTION_KEY ||
      Buffer.from(env.ENCRYPTION_KEY, "base64").length !== 32 ||
      Buffer.from(env.ENCRYPTION_KEY, "base64").toString("base64") !== env.ENCRYPTION_KEY)
  )
    throw new Error("A Production trial needs the isolated launcher, a local code and external AI disabled.");
  if (
    env.FIN_LOCAL_PLAID &&
    (!env.FIN_LOCAL_DIR ||
      !cleaned.PLAID_ENV ||
      env.PLAID_ENV !== env.FIN_LOCAL_PLAID ||
      !env.PLAID_CLIENT_ID?.trim() ||
      !env.PLAID_SECRET?.trim())
  ) {
    throw new Error("Local bank sync requires an explicit, matching Plaid environment and both credentials.");
  }
  if (
    env.FIN_LOCAL_DIR &&
    (env.NODE_ENV === "production" ||
      env.FIN_PROCESS_ROLE ||
      env.QUEUE_DATABASE_URL ||
      env.OPENAI_API_KEY ||
      [env.DATABASE_URL, env.DIRECT_URL].some((url) => !url || new URL(url).hostname !== "127.0.0.1") ||
      env.SUPABASE_URL ||
      env.SUPABASE_SECRET_KEY ||
      env.SENTRY_DSN ||
      env.PLAID_REDIRECT_URI ||
      env.PLAID_WEBHOOK_URL ||
      (!env.FIN_LOCAL_PLAID && (env.PLAID_CLIENT_ID || env.PLAID_SECRET)) ||
      env.CORS_ORIGINS ||
      env.TRUST_PROXY)
  ) {
    throw new Error(
      "Local sessions require isolated loopback databases, no hosted settings, and development or test mode.",
    );
  }
  if (env.PLAID_REDIRECT_URI) {
    const url = new URL(env.PLAID_REDIRECT_URI);
    if (
      url.protocol !== "https:" ||
      url.pathname !== "/plaid/callback" ||
      url.search ||
      url.hash ||
      url.username ||
      url.password ||
      (env.NODE_ENV === "production" &&
        !env.CORS_ORIGINS?.split(",")
          .map((x) => x.trim())
          .includes(url.origin))
    )
      throw new Error("Use the registered HTTPS /plaid/callback URL on the web app origin.");
  }
  return env;
}
