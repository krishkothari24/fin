import { ArrowRight, LoaderCircle, ScanFace, LockKeyhole } from "lucide-react";
import { GoogleIcon } from "@/components/google-icon";
import { FinBrand } from "./brand";
import harbor from "./assets/harbor.png";
// Apple's hosted button artwork, bundled locally so launch makes no third-party requests.
import appleButton from "./assets/continue-with-apple.png";

type Props = {
  native: boolean;
  apple?: boolean;
  signedIn?: boolean;
  busy: string;
  error: string;
  open: (mode: "google" | "apple" | "unlock" | "sample") => Promise<void>;
  signOut: () => Promise<void>;
  retry: () => void;
};

export function Welcome({ native, signedIn, apple, busy, error, open, signOut, retry }: Props) {
  const checking = native && signedIn === undefined;
  const sample = busy === "Opening sample data…";
  return (
    <main className="fin-gate" aria-labelledby="welcome-title">
      <div className="fin-illustration">
        <img className="fin-harbor" fetchPriority="high" src={harbor} alt="" />
        <FinBrand />
      </div>
      <div className="fin-entry">
        <section className="fin-intro">
          <h1 id="welcome-title">
            {signedIn ? (
              "Welcome back"
            ) : (
              <>
                Your money, <em>in focus.</em>
              </>
            )}
          </h1>
          <p>
            {signedIn
              ? "Unlock with Face ID or your passcode."
              : native
                ? "Sign in to get started. To restore a backup, use your original account."
                : "Try Fin with sample accounts."}
          </p>
        </section>
        <div className="fin-choices">
          {error && (
            <p className="fin-entry-error" role="alert">
              {error}
            </p>
          )}
          {checking &&
            (error ? (
              <button type="button" className="fin-key" onClick={retry}>
                Try again
              </button>
            ) : (
              <div className="fin-wait" role="status">
                <LoaderCircle className="fin-spin" aria-hidden />
                Opening Fin…
              </div>
            ))}
          {native && signedIn === false && apple && (
            <button
              className="fin-key fin-apple"
              type="button"
              disabled={!!busy}
              onClick={() => void open("apple")}
              aria-label="Continue with Apple"
            >
              {busy.includes("Apple") ? (
                <LoaderCircle className="fin-spin" aria-hidden />
              ) : (
                <img src={appleButton} alt="" width="320" height="54" />
              )}
            </button>
          )}
          {native && signedIn === false && (
            <button
              className="fin-key fin-google"
              disabled={!!busy}
              type="button"
              onClick={() => void open("google")}
            >
              {busy.includes("Google") ? <LoaderCircle className="fin-spin" aria-hidden /> : <GoogleIcon />}
              Continue with Google
            </button>
          )}
          {native && signedIn && (
            <button className="fin-key" disabled={!!busy} type="button" onClick={() => void open("unlock")}>
              {busy && !sample ? (
                <LoaderCircle className="fin-spin" aria-hidden />
              ) : (
                <ScanFace size={22} aria-hidden />
              )}{" "}
              Unlock Fin
            </button>
          )}
          <button
            className={native ? "fin-demo" : "fin-key"}
            disabled={!!busy}
            type="button"
            onClick={() => void open("sample")}
          >
            {sample && <LoaderCircle className="fin-spin" aria-hidden />}
            Explore sample data <ArrowRight size={17} aria-hidden />
          </button>
          {busy && (
            <span className="sr-only" role="status">
              {busy}
            </span>
          )}
        </div>
        {native &&
          (signedIn ? (
            <button
              className="fin-switch"
              type="button"
              aria-label="Sign out to switch accounts"
              disabled={!!busy}
              onClick={() => void signOut()}
            >
              Sign out to switch accounts
            </button>
          ) : (
            <p className="fin-privacy">
              <LockKeyhole size={13} aria-hidden />
              Your history stays on this iPhone
            </p>
          ))}
      </div>
    </main>
  );
}
