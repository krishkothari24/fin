import type { SupabaseClient } from "@supabase/supabase-js";
import { isLocal } from "./local";

const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const hostedReady = !isLocal && !!url && !!publishableKey;

// Never fall back to a public placeholder project for a password submission.
// The local app has no reason to initialize or fetch a hosted auth client.
let auth: Promise<SupabaseClient["auth"]> | undefined;
export function hostedAuth() {
  if (!hostedReady) return Promise.reject(new Error("Hosted sign-in is not configured."));
  auth ??= import("@supabase/supabase-js").then(
    ({ createClient }) =>
      createClient(url, publishableKey, { auth: { storage: window.sessionStorage } }).auth,
  );
  return auth;
}
