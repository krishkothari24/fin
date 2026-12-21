import { useEffect, useState } from "react";
import { hostedAuth } from "@/lib/supabase";

export function SecondFactor({ exit }: { exit: () => Promise<void> }) {
  const [factor, select] = useState<string>();
  const [setup, enroll] = useState<{ qr_code: string; secret: string }>();
  const [ready, setReady] = useState(false);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void hostedAuth()
      .then((auth) => auth.mfa.listFactors())
      .then(({ data, error }) => {
        if (!active) return;
        if (error) throw error;
        select(data.totp[0]?.id);
        setReady(true);
      })
      .catch(() => {
        if (active) fail("Couldn’t load authenticators. Sign out and try again.");
      });
    return () => {
      active = false;
    };
  }, []);
  async function begin() {
    setBusy(true);
    fail("");
    try {
      const auth = await hostedAuth();
      const factors = await auth.mfa.listFactors();
      if (factors.error || factors.data.totp.length) throw Error();
      for (const pending of factors.data.all.filter(
        (f) => f.factor_type === "totp" && f.status === "unverified" && f.friendly_name === "Fin",
      )) {
        const { error } = await auth.mfa.unenroll({ factorId: pending.id });
        if (error) throw error;
      }
      const { data, error } = await auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Fin",
        issuer: "Fin",
      });
      if (error) throw error;
      select(data.id);
      enroll(data.totp);
    } catch {
      fail("Couldn’t start enrollment. Reload or contact the host.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <section className="panel w-full max-w-sm space-y-4 p-6">
        <h1 className="text-xl font-bold">Two-step verification</h1>
        {ready && !factor && (
          <>
            <p>Add Fin to your authenticator app to protect your accounts.</p>
            <button className="primary" disabled={busy} onClick={begin}>
              Set up authenticator
            </button>
          </>
        )}
        {setup && (
          <>
            <p>Scan this code with your authenticator. Keep the setup key private.</p>
            <img
              width={192}
              height={192}
              className="mx-auto bg-white p-2"
              src={setup.qr_code}
              alt="Authenticator setup code"
            />
            <details>
              <summary>Enter a setup key instead</summary>
              <code className="break-all">{setup.secret}</code>
            </details>
          </>
        )}
        {factor && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const code = String(new FormData(form).get("code"));
              form.reset();
              setBusy(true);
              fail("");
              try {
                const auth = await hostedAuth();
                const { error } = await auth.mfa.challengeAndVerify({ factorId: factor, code });
                if (error) throw error;
              } catch {
                fail("Couldn’t verify this code. Use a fresh code and try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <label className="block">
              Authenticator code
              <input
                className="input mt-2 w-full"
                name="code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
              />
            </label>
            <button className="primary" disabled={busy}>
              Verify code
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <button className="text-link" onClick={() => void exit()}>
          Sign out
        </button>
      </section>
    </main>
  );
}
