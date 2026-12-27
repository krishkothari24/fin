// Run node scripts/ios-sandbox.mjs before deploying. No provider secrets
// or service-role keys are sent to the Capacitor client.
import { live } from "./bank.js";
Deno.serve(
  live({
    url: Deno.env.get("SUPABASE_URL")!,
    anon: Deno.env.get("SUPABASE_ANON_KEY")!,
    database: Deno.env.get("SUPABASE_DB_URL")!,
  }),
);
