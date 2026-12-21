export const isLocal = import.meta.env.VITE_FIN_LOCAL === "true";
export const storageKey = "fin.local";
export async function fetchLocalStatus() {
  const response = await fetch("/api/local/status", {
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    mode: "same-origin",
  });
  if (!response.ok) throw Error("Could not connect to the local server.");
  return response.json();
}
export interface Session {
  user: { id: string; email?: string; localPlaid?: "production" | "sandbox"; localTrial?: "guided" };
}
export type LocalSession = Session & { token: string; expiresAt: number };
let trialSession: LocalSession | null = null;
// A privacy setting can deny storage at any time. Local lock and cleanup
// must still clear in-memory data, even if the browser rejects this call.
export function clearStoredSession(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // The trial never writes a browser credential to storage.
  }
}
export function forgetLocal() {
  trialSession = null;
  clearStoredSession(storageKey);
}
export const localLockChannel = "fin.personal.lock";
export function localSession(): LocalSession | null {
  if (!isLocal) return null;
  if (trialSession) return trialSession;
  try {
    const cached = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    return cached?.user?.localTrial ? null : cached;
  } catch {
    return null;
  }
}
export async function enter(workspace: "sample" | "personal", password?: string) {
  const response = await fetch("/api/local/session", {
    method: "POST",
    redirect: "error",
    mode: "same-origin",
    cache: "no-store",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspace, password }),
  });
  if (!response.ok) throw new Error((await response.json()).message ?? "Couldn't sign in");
  const session: LocalSession = await response.json();
  if (session.user.localTrial) trialSession = session;
  else sessionStorage.setItem(storageKey, JSON.stringify(session));
  return session;
}
