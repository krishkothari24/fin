import { trialIdleMs } from "@fin/shared";
import { localSession, type LocalSession } from "./local";

function control(token: string, action: "lock" | "activity") {
  return fetch("/api/local/" + action, {
    method: "POST",
    headers: { Authorization: "Bearer " + token },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    mode: "same-origin",
    keepalive: action === "lock",
  });
}

export const revokeLocal = (token: string) => control(token, "lock").catch(() => undefined);

// Browser timers can pause during sleep or in a background tab. Check the
// absolute deadlines again before counting any interaction as new activity.
// The API enforces both independently, even if the browser disappears.
export function watchTrialSession(session: LocalSession, reset: () => void) {
  let idleUntil = Date.now() + trialIdleMs;
  let reportAfter = Date.now() + 30_000;
  let reportTimer: number | undefined;
  let idleTimer: number;
  let stopped = false;
  const expire = () => {
    if (stopped || localSession()?.token !== session.token) return;
    stopped = true;
    void revokeLocal(session.token);
    reset();
  };
  const check = () => {
    if (stopped) return;
    const remaining = Math.min(idleUntil, session.expiresAt) - Date.now();
    if (remaining <= 0) return expire();
    window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(check, remaining);
  };
  const report = () => {
    reportTimer = undefined;
    check();
    if (stopped) return;
    reportAfter = Date.now() + 30_000;
    void control(session.token, "activity")
      .then((response) => {
        if (!response.ok) expire();
      })
      .catch(expire);
  };
  const activity = (event: Event) => {
    if (stopped || !event.isTrusted || document.hidden) return;
    const now = Date.now();
    if (now >= Math.min(idleUntil, session.expiresAt)) return expire();
    idleUntil = now + trialIdleMs;
    reportTimer ??= window.setTimeout(report, Math.max(0, reportAfter - now));
  };
  const hide = (event: PageTransitionEvent) => {
    if (event.persisted) {
      // Avoid a flash of private content when restored from back/forward cache.
      document.documentElement.style.visibility = "hidden";
      window.addEventListener("pageshow", () => location.reload(), { once: true });
    }
    expire();
  };
  const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
  for (const name of events) window.addEventListener(name, activity, { capture: true, passive: true });
  document.addEventListener("visibilitychange", check);
  window.addEventListener("focus", check);
  window.addEventListener("pagehide", hide);
  check();
  return () => {
    stopped = true;
    window.clearTimeout(idleTimer);
    window.clearTimeout(reportTimer);
    for (const name of events) window.removeEventListener(name, activity, true);
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("focus", check);
    window.removeEventListener("pagehide", hide);
  };
}
