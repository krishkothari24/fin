import { SecondFactor } from "@/components/second-factor";
// Only gates the UI. The API independently verifies signature, membership and assurance.
function verified(token: string) {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal === "aal2";
  } catch {
    return false;
  }
}
import { AuthContext } from "@/hooks/use-auth";
import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { hostedAuth, hostedReady } from "@/lib/supabase";
import { UNAUTHORIZED_EVENT } from "@/lib/api";
import {
  clearStoredSession,
  enter,
  fetchLocalStatus,
  forgetLocal,
  isLocal,
  localLockChannel,
  localSession,
  type Session,
} from "@/lib/local";
import { revokeLocal, watchTrialSession } from "@/lib/trial-session";

let initial: Promise<Session | null> | undefined;
async function startLocal() {
  const session = localSession();
  if (session && session.expiresAt > Date.now()) return session;
  forgetLocal();
  if (location.pathname === "/sign-in") return null;
  const status = await fetchLocalStatus();
  if (status.initialized) return null;
  return enter("sample");
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [challenge, setChallenge] = useState("");
  const [loading, setLoading] = useState(true);
  const client = useQueryClient();
  useEffect(() => {
    let active = true;
    let activeUser: string | undefined;
    function change(next: Session | null) {
      if (!active) return;
      if (!next || (activeUser && activeUser !== next.user.id)) {
        client.clear();
        clearStoredSession("fin.link");
        clearStoredSession("fin.local-link");
      }
      activeUser = next?.user.id;
      setSession(next);
      setLoading(false);
    }
    const reset = () => {
      if (isLocal) {
        forgetLocal();
        initial = undefined;
        change(null);
      } else
        void hostedAuth()
          .then((auth) => auth.signOut())
          .catch(() => change(null));
    };
    window.addEventListener(UNAUTHORIZED_EVENT, reset);
    let unsubscribe: (() => void) | undefined;
    if (isLocal) {
      initial ??= startLocal();
      initial.then(change).catch(() => change(null));
    } else if (!hostedReady) change(null);
    else {
      void hostedAuth()
        .then((auth) => {
          if (!active) return;
          const { data } = auth.onAuthStateChange((_event, newSession) => {
            if (!active) return;
            const pending = newSession && !verified(newSession.access_token) ? newSession.user.id : "";
            setChallenge(pending);
            change(pending ? null : newSession);
          });
          unsubscribe = () => data.subscription.unsubscribe();
        })
        .catch(() => change(null));
    }
    return () => {
      active = false;
      unsubscribe?.();
      window.removeEventListener(UNAUTHORIZED_EVENT, reset);
    };
  }, [client]);
  useEffect(() => {
    if (!isLocal || !session) return;
    const active = localSession();
    if (!active) return;
    const reset = () => {
      if (localSession()?.token === active.token) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    };
    const check = () => {
      if (Date.now() >= active.expiresAt) reset();
    };
    const stop = active.user.localTrial ? watchTrialSession(active, reset) : undefined;
    const timer = stop ? undefined : window.setTimeout(reset, Math.max(0, active.expiresAt - Date.now()));
    if (!stop) document.addEventListener("visibilitychange", check);
    const channel =
      active.user.email === "Personal" && typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(localLockChannel)
        : null;
    if (channel) channel.onmessage = reset;
    return () => {
      stop?.();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      channel?.close();
    };
  }, [session]);
  async function signOut() {
    if (isLocal) {
      const token = localSession()?.token;
      forgetLocal();
      clearStoredSession("fin.local-link");
      initial = undefined;
      client.clear();
      setSession(null);
      if (token) await revokeLocal(token);
    } else await (await hostedAuth()).signOut();
  }
  if (challenge) return <SecondFactor key={challenge} exit={signOut} />;
  function unlockTrial() {
    const next = localSession();
    if (next?.user.localTrial) {
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel(localLockChannel);
        channel.postMessage("lock");
        channel.close();
      }
      client.clear();
      setSession(next);
    }
  }
  return (
    <AuthContext.Provider value={{ session, loading, signOut, unlockTrial }}>{children}</AuthContext.Provider>
  );
}
