import { GoogleIcon } from "@/components/google-icon";
import { useState } from "react";
import { Navigate } from "react-router";
import { hostedAuth, hostedReady } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";

export function SignInRoute() {
  const { session, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!loading && session) return <Navigate to="/" replace />;

  if (!hostedReady)
    return (
      <main className="grid min-h-dvh place-items-center px-5">
        <div className="panel max-w-md p-7">
          <h1>Hosted sign-in is unavailable</h1>
          <p className="mt-3 text-text-secondary">
            Set the Supabase URL and publishable key for this build. To run Fin privately on your computer,
            use <code>pnpm local</code> in the repository.
          </p>
        </div>
      </main>
    );

  async function handleGoogleSignIn() {
    setError(null);
    setSubmitting(true);
    try {
      const { error: authError } = await (
        await hostedAuth()
      ).signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin + "/sign-in" },
      });
      if (authError) setError(authError.message);
    } catch {
      setError("Couldn’t reach the sign-in service. Reload and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const auth = await hostedAuth();

      const { error: authError } = await auth.signInWithPassword({ email, password });
      if (authError) setError(authError.message);
    } catch {
      setError("Couldn’t reach the sign-in service. Reload and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 bg-bg px-4">
      <Logo />
      <div className="w-full max-w-[380px] rounded-[14px] border border-border-subtle bg-surface p-6">
        <h1 className="text-[20px] font-bold tracking-[-0.01em] text-text-primary">Welcome back</h1>
        {import.meta.env.VITE_GOOGLE_SIGN_IN === "true" && (
          <>
            <button
              type="button"
              disabled={submitting}
              onClick={handleGoogleSignIn}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-[10px] border border-border-subtle bg-surface py-2.5 text-[13.5px] font-semibold text-text-primary transition-colors hover:bg-bg"
            >
              <GoogleIcon />
              Continue with Google
            </button>

            <div className="mt-4 flex items-center gap-3">
              <div className="h-px flex-1 bg-border-subtle" />
              <span className="text-[12px] font-medium text-text-secondary">or</span>
              <div className="h-px flex-1 bg-border-subtle" />
            </div>
          </>
        )}
        <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit}>
          <Field label="Email">
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input"
            />
          </Field>
          <Field label="Password">
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input"
            />
          </Field>

          {error && <p className="text-[13px] font-medium text-danger">{error}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 rounded-[10px] bg-accent py-2.5 text-[13.5px] font-semibold text-bg transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {submitting ? "Please wait…" : "Sign in"}
          </button>
          <button
            type="button"
            disabled={submitting || !email}
            className="text-link"
            onClick={async () => {
              setSubmitting(true);
              setError(null);
              setSent(false);
              try {
                const auth = await hostedAuth();
                await auth.signInWithOtp({
                  email,
                  options: { shouldCreateUser: false, emailRedirectTo: location.origin + "/sign-in" },
                });
                setSent(true);
              } catch {
                setError("Couldn’t reach the sign-in service.");
              } finally {
                setSubmitting(false);
              }
            }}
          >
            Email me a sign-in link
          </button>
          {sent && (
            <p role="status">If you’re invited, check your inbox. Open the latest link in this browser.</p>
          )}
        </form>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium text-text-secondary">{label}</span>
      {children}
    </label>
  );
}

function Logo() {
  return (
    <div className="inline-flex items-center gap-2.5 text-[25px] font-bold tracking-[-.055em]">
      <img src="/favicon.svg" alt="" width={32} height={32} />
      Fin
    </div>
  );
}
