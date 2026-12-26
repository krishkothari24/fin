// Run node scripts/ios-sandbox.mjs before deploying. No provider secrets
// or service-role keys are sent to the Capacitor client.
import { sandbox } from "./bank.js";
Deno.serve(
  sandbox({
    url: Deno.env.get("SUPABASE_URL")!,
    anon: Deno.env.get("SUPABASE_ANON_KEY")!,
    database: Deno.env.get("SUPABASE_DB_URL")!,
  }),
);
