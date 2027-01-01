import { spending } from "./bank.js";

Deno.serve(spending({
  url: Deno.env.get("SUPABASE_URL")!,
  anon: Deno.env.get("SUPABASE_ANON_KEY")!,
  database: Deno.env.get("SUPABASE_DB_URL")!,
}));
