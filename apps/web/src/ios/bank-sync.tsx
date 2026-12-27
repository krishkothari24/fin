import type { BankSyncOutcome } from "./ledger";
import type { useBankSync } from "./use-bank-sync";

const outcomeText: Record<BankSyncOutcome["state"], string> = {
  ready: "Up to date",
  history: "More activity is loading. Sync again shortly.",
  preparing: "Plaid is preparing activity. Sync again shortly.",
  reconnect: "Disconnect this test bank and link it again.",
  error: "Sync failed. Try again.",
};

export function BankSyncPanel({ bank }: { bank: ReturnType<typeof useBankSync> }) {
  return (
    <>
      {bank.busy && <p role="status">Syncing your accounts…</p>}
      {bank.error && (
        <p role="alert" className="text-danger">
          {bank.error}
        </p>
      )}
      {!!bank.outcomes?.length && (
        <ul aria-label="Account sync status">
          {bank.outcomes.map((result, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2">
              <span>{result.name}</span>
              <span>
                {result.state === "reconnect" && bank.account?.realm === "production"
                  ? "Bank authorization needs attention. Keep this connection."
                  : outcomeText[result.state]}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(!bank.account ||
        bank.account.realm === "production" ||
        bank.account.connections.some((c) => !c.removing)) && (
        <button type="button" disabled={bank.busy} className="btn" onClick={() => void bank.sync()}>
          {bank.account ? "Sync now" : "Retry connection"}
        </button>
      )}
    </>
  );
}
