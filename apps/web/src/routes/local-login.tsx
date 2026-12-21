import { useEffect, useState } from "react";
import { Navigate } from "react-router";
import { LockKeyhole } from "lucide-react";
import { enter, fetchLocalStatus } from "@/lib/local";
import { useAuth } from "@/hooks/use-auth";
import { useTrialSync } from "@/hooks/use-trial-sync";

export function LocalLogin() {
  const { session, loading, unlockTrial } = useAuth();
  const sync = useTrialSync();
  const [trial, setTrial] = useState(false);
  const [initialized, setInitialized] = useState<boolean>();
  const [mode, setMode] = useState<"production" | "sandbox">();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    fetchLocalStatus()
      .then((data) => {
        setInitialized(data.initialized);
        setMode(data.localPlaid);
        setTrial(!!data.localTrial);
      })
      .catch(() => setError("Could not connect to the local server."));
  }, []);
  if (session) return <Navigate to={session.user.localTrial ? "/accounts" : "/"} replace />;
  async function login(mode: "sample" | "personal") {
    setBusy(true);
    setError("");
    if (trial) setPassword("");
    try {
      const next = await enter(mode, mode === "personal" ? password : undefined);
      if (next.user.localTrial) {
        unlockTrial();
        // One explicit unlock event. Route changes and tab focus never trigger a sync.
        if (next.user.localTrial === "guided" && next.user.localPlaid === "production") sync.mutate("unlock");
      } else location.replace("/");
    } catch (e) {
      setError(
        trial && e instanceof TypeError
          ? "Fin is offline. Check Terminal for “Trial volume ejected”, then reopen Open Plaid Trial.command."
          : String((e as Error).message),
      );
      setBusy(false);
    }
  }
  return (
    <div className="grid min-h-dvh place-items-center px-5">
      <form
        className="panel grid w-full max-w-[415px] gap-5 p-8"
        onSubmit={(e) => {
          e.preventDefault();
          if (!initialized && new FormData(e.currentTarget).get("repeat") !== password) {
            setError("Passwords don’t match.");
            return;
          }
          void login("personal");
        }}
      >
        <LockKeyhole className="text-accent" size={26} />
        <div>
          <h1>
            {trial ? "Unlock your Plaid trial" : initialized ? "Unlock Fin" : "Set up your private workspace"}
          </h1>
          {mode && (
            <p className="mt-3 text-sm text-accent">
              {trial
                ? "Production · US investment, credit card and bank accounts"
                : mode === "sandbox"
                  ? "Plaid Sandbox uses your local password and separate test records."
                  : "Plaid connections are enabled for your personal workspace."}
            </p>
          )}
          <p className="mt-2 text-sm text-text-secondary">
            {trial
              ? "Use the temporary code from Terminal. Press Return there for a new code. Never enter a vault passphrase, Plaid key or bank password here."
              : initialized
                ? "Enter your local password to see your accounts."
                : "Your data stays in a separate database profile on this device. Keep your password safe. There’s no email reset."}
          </p>
          {trial && (
            <p className="mt-2 text-sm text-text-secondary">
              After a lock, sign back in within 5 minutes. Otherwise Fin stops and tries to eject the vault.
              After ejection, double-click <strong>Open Plaid Trial.command</strong> to start again.
            </p>
          )}
        </div>
        <label>
          {trial ? "Temporary Fin code" : "Local password"}
          <input
            className="input mt-2 w-full"
            minLength={trial ? 16 : 12}
            maxLength={trial ? 16 : 256}
            required
            placeholder={trial ? "16 characters from Terminal" : "At least 12 characters"}
            type="password"
            autoComplete={trial ? "one-time-code" : initialized ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {initialized === false && (
          <label>
            Confirm password
            <input
              className="input mt-2 w-full"
              name="repeat"
              type="password"
              required
              autoComplete="new-password"
            />
          </label>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <button className="primary" disabled={initialized === undefined || loading || busy}>
          {initialized ? "Unlock workspace" : "Create workspace"}
        </button>
        {initialized !== undefined && !trial && (
          <button
            type="button"
            disabled={busy || loading}
            className="text-accent"
            onClick={() => login("sample")}
          >
            Explore with sample data
          </button>
        )}
      </form>
    </div>
  );
}
