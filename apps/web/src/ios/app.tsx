import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { ArrowLeft, ArrowRight, LockKeyhole, Wallet } from "lucide-react";
import { ledger, workspaceError, type LedgerOverview } from "./ledger";
import { Overview } from "./overview";
import { PersonalWorkspace } from "./personal-workspace";

const sample: LedgerOverview = {
  cashBalance: "9106.04",
  accounts: [
    { id: "checking", name: "Everyday checking", currentBalance: "2856.04", currency: "USD" },
    { id: "savings", name: "Emergency savings", currentBalance: "6250.00", currency: "USD" },
  ],
  transactions: [
    { id: "groceries", accountId: "checking", name: "Groceries", date: "2026-12-17", amount: "68.42", currency: "USD" },
    { id: "payroll", accountId: "checking", name: "Payroll", date: "2026-12-15", amount: "-2450.00", currency: "USD" },
    { id: "coffee", accountId: "checking", name: "Coffee shop", date: "2026-12-14", amount: "5.75", currency: "USD" },
  ],
};

type Screen = { kind: "home" } | { kind: "sample" } | { kind: "personal"; initial: LedgerOverview };

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<"sample" | "personal" | null>(null);
  const sampleButton = useRef<HTMLButtonElement>(null);
  const personalButton = useRef<HTMLButtonElement>(null);
  const native = Capacitor.getPlatform() === "ios";

  useEffect(() => {
    if (!native) return;
    const listener = ledger.addListener("locked", () => {
      setScreen({ kind: "home" });
    });
    return () => { void listener.then((handle) => handle.remove()); };
  }, [native]);

  useEffect(() => {
    if (screen.kind !== "home") heading.current?.focus();
    else if (returnFocus.current === "sample") sampleButton.current?.focus();
    else if (returnFocus.current === "personal") personalButton.current?.focus();
  }, [screen.kind]);

  async function openPersonal() {
    if (unlocking) return;
    setUnlocking(true);
    setError("");
    try {
      const initial = await ledger.unlock();
      returnFocus.current = "personal";
      setScreen({ kind: "personal", initial });
    } catch (failure) {
      setError(workspaceError(failure));
    } finally {
      setUnlocking(false);
    }
  }

  async function goHome() {
    if (screen.kind === "personal") {
      try {
        await ledger.lock();
      } catch (failure) {
        setError(workspaceError(failure));
      }
    }
    setScreen({ kind: "home" });
  }

  return (
    <main className="ios-shell">
      <header className="ios-header">
        <img src="/favicon.svg" width="36" height="36" alt="" />
        <span>Fin</span>
      </header>
      {screen.kind === "home" ? (
        <section className="ios-welcome" aria-labelledby="welcome-title">
          <h1 id="welcome-title">Welcome to Fin</h1>
          <p>{native ? "Open your personal workspace or explore sample data." : "Explore balances and recent activity with sample data."}</p>
          {native && (
            <button className="ios-open-sample" type="button" ref={personalButton} disabled={unlocking} onClick={() => void openPersonal()}>
              <LockKeyhole size={21} aria-hidden="true" />
              <span>{unlocking ? "Unlocking…" : "Unlock personal workspace"}</span>
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          )}
          <button className="ios-open-sample" type="button" ref={sampleButton} disabled={unlocking} onClick={() => {
            returnFocus.current = "sample";
            setError("");
            setScreen({ kind: "sample" });
          }}>
            <Wallet size={21} aria-hidden="true" />
            <span>Explore sample workspace</span>
            <ArrowRight size={18} aria-hidden="true" />
          </button>
          {error && <p role="alert" className="ios-error">{error}</p>}
        </section>
      ) : (
        <>
          <button className="ios-back" type="button" onClick={() => void goHome()}>
            <ArrowLeft size={18} aria-hidden="true" /> {screen.kind === "personal" ? "Lock and return home" : "Home"}
          </button>
          <h1 ref={heading} tabIndex={-1}>{screen.kind === "sample" ? "Sample workspace" : "Personal workspace"}</h1>
          {screen.kind === "sample" ? <Overview data={sample} /> : <PersonalWorkspace initial={screen.initial} />}
        </>
      )}
    </main>
  );
}
