/**
 * Optional standalone helper for a dedicated staging project. Fin itself
 * never needs an administrative API key. Run in an interactive terminal:
 * pnpm --filter @fin/api exec ts-node scripts/create-test-user.ts [test-email]
 */
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { resolve } from "node:path";

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length > 3)
    throw Error("Use a private terminal. Supply only an optional email on the command line.");
  const envPath = resolve(__dirname, "../.env");
  if (process.env.NODE_ENV !== "test" && existsSync(envPath)) process.loadEnvFile(envPath);
  const { SUPABASE_URL: project, SUPABASE_SECRET_KEY: key, NODE_ENV, PLAID_ENV } = process.env;
  if (NODE_ENV === "production" || PLAID_ENV !== "sandbox" || process.env.FIN_LOCAL_DIR)
    throw Error("This helper is for a dedicated staging project with PLAID_ENV=sandbox.");
  if (!project || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(project) || !key?.startsWith("sb_secret_"))
    throw Error("Set the staging SUPABASE_URL and a temporary server-only SUPABASE_SECRET_KEY.");
  const email = process.argv[2] ?? "test-" + randomUUID() + "@fin-dev.test";
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw Error("Enter a valid test email.");
  console.log("Creating a confirmed staging account on " + new URL(project).origin + " for " + email);
  const terminal = createInterface({
    input: process.stdin,
    terminal: true,
    historySize: 0,
    output: new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    }),
  });
  terminal.once("SIGINT", () => {
    terminal.close();
    process.exit(130);
  });
  let password: string;
  try {
    process.stdout.write("Test password, at least 12 characters (hidden) ");
    password = await terminal.question("");
    process.stdout.write("\n");
    if (password.length < 12 || password.length > 128) throw Error("Choose 12 to 128 characters.");
  } finally {
    terminal.close();
  }
  const response = await fetch(new URL("/auth/v1/admin/users", project), {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, email_confirm: true }),
  }).catch(() => {
    throw Error("Could not reach the staging project.");
  });
  if (!response.ok)
    throw Error(
      "Creation failed with status " + response.status + ". Check the staging project's Auth logs.",
    );
  console.log("Created a confirmed test user. Delete it from staging after testing.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Unable to create the test user.");
  process.exitCode = 1;
});
