import type { FormEvent } from "react";
import { FormField } from "@/components/ui/form-field";
import type { BankSyncOutcome } from "./ledger";
import type { useBankSync } from "./use-bank-sync";

const outcomeText: Record<BankSyncOutcome["state"], string> = {
  ready: "Up to date",
  history: "Available data synced. More activity is still loading.",
  preparing: "The institution is preparing activity. Try syncing again shortly.",
  reconnect: "Reconnect this account in Fin on your Mac.",
  error: "Sync failed. Try again.",
};

export function BankSyncPanel({ bank, close }: { bank: ReturnType<typeof useBankSync>; close: () => void }) {
  function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void bank.pair(String(fields.get("address") ?? ""), String(fields.get("code") ?? ""));
  }

  return (
    <section className="ios-form" aria-labelledby="bank-sync-title">
      <h2 id="bank-sync-title">Bank and investment sync</h2>
      {!bank.paired && (
        <>
          <p>Generate a pairing code in Fin on your Mac under Settings → Connected Accounts.</p>
          <form onSubmit={pair}>
            <fieldset disabled={bank.busy}>
              <FormField label="Mac relay address">
                <input className="input" name="address" type="url" required autoCapitalize="none" autoComplete="off" />
              </FormField>
              <FormField label="Pairing code">
                <input className="input" name="code" type="password" required autoComplete="off" maxLength={64} />
              </FormField>
              <div className="ios-actions"><button className="primary" type="submit">Pair and sync</button></div>
            </fieldset>
          </form>
        </>
      )}
      {bank.busy && <p role="status">Syncing connected accounts…</p>}
      {bank.error && <p role="alert" className="ios-error">{bank.error}</p>}
      {bank.outcomes?.length === 0 && <p>No connected USD bank, credit, or brokerage accounts on the Mac.</p>}
      {!!bank.outcomes?.length && (
        <ul className="ios-list" aria-label="Account sync status">
          {bank.outcomes.map((result, index) => (
            <li key={index}><span>{result.name}</span><span>{outcomeText[result.state]}</span></li>
          ))}
        </ul>
      )}
      <div className="ios-actions">
        {bank.paired && (
          <>
            <button className="primary" type="button" disabled={bank.busy} onClick={() => void bank.sync()}>Sync now</button>
            <button className="btn" type="button" disabled={bank.busy} onClick={() => void bank.forget()}>Forget this Mac</button>
          </>
        )}
        <button className="btn" type="button" onClick={close}>Back to overview</button>
      </div>
    </section>
  );
}
