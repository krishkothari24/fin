// Pure format checks, also used by the offline deployment preflight. Never
// interpolate values, provider URLs, or an underlying URL parse error in output.
const required = [
  "DATABASE_URL",
  "QUEUE_DATABASE_URL",
  "FIN_PROCESS_ROLE",
  "FIN_MEMBER_IDS",
  "SUPABASE_URL",
  "PLAID_ENV",
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
  "PLAID_WEBHOOK_URL",
  "CORS_ORIGINS",
  "ENCRYPTION_KEY",
] as const;
function parse(value: unknown) {
  if (typeof value !== "string") return;
  try {
    return new URL(value);
  } catch {
    return;
  }
}
function webUrl(value: unknown, path: string) {
  const u = parse(value);
  return (
    !!u &&
    u.protocol === "https:" &&
    !u.username &&
    !u.password &&
    !u.search &&
    !u.hash &&
    u.pathname === path &&
    !u.hostname.includes("*")
  );
}
export function hostedIssues(values: Record<string, unknown>) {
  const issues: string[] = [];
  const worker = values.FIN_PROCESS_ROLE === "worker";
  const imports = values.FIN_BANK_SYNC === "off";
  if (values.FIN_BANK_SYNC && !["on", "off"].includes(String(values.FIN_BANK_SYNC)))
    issues.push("Choose on or off for FIN_BANK_SYNC.");
  if (
    imports &&
    ["PLAID_CLIENT_ID", "PLAID_SECRET", "PLAID_WEBHOOK_URL", "PLAID_REDIRECT_URI"].some((key) => values[key])
  )
    issues.push("Remove Plaid credentials and callbacks when bank sync is off.");
  const fields = worker
    ? ["QUEUE_DATABASE_URL", "ENCRYPTION_KEY", "PLAID_ENV", "PLAID_CLIENT_ID", "PLAID_SECRET"]
    : required;
  if (!worker && values.FIN_PROCESS_ROLE !== "api") issues.push("Choose api or worker for FIN_PROCESS_ROLE.");
  if (
    values.DIRECT_URL ||
    values.SUPABASE_SECRET_KEY ||
    values.SUPABASE_SERVICE_ROLE_KEY ||
    values.OLLAMA_MODEL
  )
    issues.push("Remove owner, administrative and local model settings from runtime.");
  if (worker && (values.OPENAI_API_KEY || values.DATABASE_URL))
    issues.push("Remove API-only secrets from the worker.");
  const members = String(values.FIN_MEMBER_IDS ?? "")
    .split(",")
    .map((id) => id.trim());
  if (
    !worker &&
    (members.length > 10 || members.some((id) => !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)))
  )
    issues.push("Set FIN_MEMBER_IDS to one through ten invited UUIDs.");
  if (values.OPENAI_API_KEY && !/^sk-(?!admin-)[A-Za-z0-9_-]{20,512}$/.test(String(values.OPENAI_API_KEY)))
    issues.push("Use an OpenAI project key.");
  if (
    values.FIN_AI_BUDGET_CENTS !== undefined &&
    (!/^\d+$/.test(String(values.FIN_AI_BUDGET_CENTS)) ||
      Number(values.FIN_AI_BUDGET_CENTS) < 1 ||
      Number(values.FIN_AI_BUDGET_CENTS) > 5000)
  )
    issues.push("Check FIN_AI_BUDGET_CENTS (1 to 5000).");
  const missing = fields
    .filter((k) => !imports || !k.startsWith("PLAID_"))
    .filter((key) => typeof values[key] !== "string" || !String(values[key]).trim());
  if (missing.length) issues.push("Missing API settings: " + missing.join(", "));
  if (values.FIN_LOCAL_DIR || values.FIN_LOCAL_PLAID)
    issues.push("Remove local launcher settings from the API host.");
  if (values.PLAID_ENV && !["sandbox", "production"].includes(String(values.PLAID_ENV)))
    issues.push("Choose sandbox or production for PLAID_ENV.");
  if (values.PLAID_SECRET && values.PLAID_CLIENT_ID === values.PLAID_SECRET)
    issues.push("Use different values for PLAID_CLIENT_ID and PLAID_SECRET.");
  if (values.ENCRYPTION_KEY) {
    const encoded = String(values.ENCRYPTION_KEY);
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length !== 32 || bytes.toString("base64") !== encoded)
      issues.push("ENCRYPTION_KEY must be 32 bytes encoded as base64.");
  }
  const origins = String(values.CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim());
  if (values.CORS_ORIGINS && origins.some((o) => !webUrl(o, "/") || parse(o)?.origin !== o))
    issues.push("CORS_ORIGINS must contain exact HTTPS origins without paths or trailing slashes.");
  if (values.SUPABASE_URL && !webUrl(values.SUPABASE_URL, "/"))
    issues.push("SUPABASE_URL must be an HTTPS project origin.");
  if (values.PLAID_WEBHOOK_URL && !webUrl(values.PLAID_WEBHOOK_URL, "/api/plaid/webhook"))
    issues.push("PLAID_WEBHOOK_URL must be an HTTPS URL ending in /api/plaid/webhook.");
  if (
    values.PLAID_REDIRECT_URI &&
    (!webUrl(values.PLAID_REDIRECT_URI, "/plaid/callback") ||
      !origins.includes(parse(values.PLAID_REDIRECT_URI)?.origin ?? ""))
  )
    issues.push("Register PLAID_REDIRECT_URI at /plaid/callback on an allowed browser origin.");
  for (const field of ["DATABASE_URL", "QUEUE_DATABASE_URL"] as const) {
    if (!values[field]) continue;
    const db = parse(values[field]);
    if (
      !db ||
      !["postgres:", "postgresql:"].includes(db.protocol) ||
      !db.username ||
      !db.password ||
      !db.hostname ||
      db.hash
    ) {
      issues.push(field + " must contain a PostgreSQL connection string with a URL-encoded login.");
      continue;
    }
    if (
      db.searchParams.get("sslmode") !== "require" ||
      db.searchParams.get("sslaccept") !== "strict" ||
      db.searchParams.getAll("sslmode").length !== 1 ||
      db.searchParams.getAll("sslaccept").length !== 1
    )
      issues.push("Use sslmode=require and sslaccept=strict in " + field + ".");
    const runtime = field === "DATABASE_URL";
    const expected = runtime ? "app_runtime" : worker ? "fin_worker" : "fin_dispatch";
    if (db.username.split(".")[0] !== expected) issues.push(field + " must use " + expected + ".");
    if (runtime && db.port === "6543" && db.searchParams.get("pgbouncer") !== "true")
      issues.push("Use pgbouncer=true on the transaction pooler in DATABASE_URL.");
    if (!runtime && (db.port === "6543" || db.searchParams.get("pgbouncer") === "true"))
      issues.push("QUEUE_DATABASE_URL needs a direct connection or session pooler.");
  }
  return issues;
}
export function deploymentIssues(
  api: Record<string, string | undefined>,
  web: Record<string, string | undefined>,
) {
  const issues = hostedIssues(api);
  if (api.FIN_PROCESS_ROLE !== "api") issues.push("Expected API settings.");
  if (api.NODE_ENV !== "production") issues.push("Set NODE_ENV to production on the API host.");
  const missing = ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_API_BASE_URL"].filter(
    (k) => !web[k],
  );
  if (missing.length) issues.push("Missing web settings: " + missing.join(", "));
  if (web.VITE_FIN_LOCAL) issues.push("Unset VITE_FIN_LOCAL for hosted builds.");
  if (
    web.VITE_SUPABASE_URL &&
    (parse(web.VITE_SUPABASE_URL)?.origin !== parse(api.SUPABASE_URL)?.origin ||
      !webUrl(web.VITE_SUPABASE_URL, "/"))
  )
    issues.push("VITE_SUPABASE_URL must match the API's Supabase project.");
  if (
    web.VITE_SUPABASE_PUBLISHABLE_KEY &&
    !/^sb_publishable_[A-Za-z0-9_-]+$/.test(web.VITE_SUPABASE_PUBLISHABLE_KEY)
  )
    issues.push("Use the Supabase publishable key in VITE_SUPABASE_PUBLISHABLE_KEY.");
  if (
    web.VITE_API_BASE_URL &&
    (!webUrl(web.VITE_API_BASE_URL, "/api") ||
      (api.FIN_BANK_SYNC !== "off" &&
        parse(web.VITE_API_BASE_URL)?.origin !== parse(api.PLAID_WEBHOOK_URL)?.origin))
  )
    issues.push("VITE_API_BASE_URL should end in /api on the configured webhook origin.");
  if ((api.FIN_BANK_SYNC === "off") !== (web.VITE_BANK_SYNC === "off"))
    issues.push("Match FIN_BANK_SYNC and VITE_BANK_SYNC.");
  if (web.VITE_GOOGLE_SIGN_IN && !["true", "false"].includes(web.VITE_GOOGLE_SIGN_IN))
    issues.push("Use true or false for VITE_GOOGLE_SIGN_IN.");
  for (const [name, value] of Object.entries(web)) {
    if (!name.startsWith("VITE_") || !value) continue;
    if (
      /(SECRET|PASSWORD|DATABASE_URL|DIRECT_URL|ENCRYPTION_KEY|PRIVATE_KEY|SERVICE_ROLE|PLAID_CLIENT_ID)/.test(
        name,
      ) ||
      /^(sb_secret_|sk-|postgres(?:ql)?:)/.test(value) ||
      /OPENAI|QUEUE_DATABASE/.test(name) ||
      [
        "PLAID_SECRET",
        "PLAID_CLIENT_ID",
        "DIRECT_URL",
        "DATABASE_URL",
        "ENCRYPTION_KEY",
        "SUPABASE_SECRET_KEY",
        "QUEUE_DATABASE_URL",
        "OPENAI_API_KEY",
      ].some((k) => value === api[k])
    )
      issues.push("Remove private data from " + name + ". Vite settings are public.");
  }
  return issues;
}
