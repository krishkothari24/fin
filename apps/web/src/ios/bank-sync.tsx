import { SyncProgress } from "@/components/sync-progress";
import { useItems } from "@/lib/queries";
import type { BankSyncOutcome } from "./ledger";
import type { useBankSync } from "./use-bank-sync";

const outcomeText: Record<BankSyncOutcome["state"], string> = {
  ready: "Up to date",
  history: "More activity is loading. Refresh again shortly.",
  preparing: "Plaid is preparing activity. Refresh again shortly.",
  reconnect: "Disconnect this test bank and link it again.",
  error: "Couldn’t refresh. Try again.",
};

export function LastSaved({ value }: { value: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value))) return <span>Waiting for first update</span>;
  const date = new Date(value);
  return (
    <time dateTime={value} title={date.toLocaleString()}>
      {date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}

export function BankSyncPanel({ bank }: { bank: ReturnType<typeof useBankSync> }) {
  const { data } = useItems();
  const banks = data
    ?.filter((b) => b.source === "plaid" && b.accounts && bank.isLinked(b.institutionName))
    .sort(
      (a, b) => (a.institutionName ?? "").localeCompare(b.institutionName ?? "") || a.id.localeCompare(b.id),
    );
  const firstUpdate = banks?.[0]?.lastSyncedAt;
  const savedTogether =
    firstUpdate &&
    banks?.every(
      (b) =>
        b.lastSyncedAt &&
        Math.floor(Date.parse(b.lastSyncedAt) / 60000) === Math.floor(Date.parse(firstUpdate) / 60000),
    );
  const issues = bank.outcomes?.filter((result) => result.state !== "ready");
  const ready =
    !bank.error &&
    !!bank.outcomes?.length &&
    !issues?.length &&
    !!banks?.length &&
    banks.every((b) => b.status === "good" && b.progress.every((p) => p.state === "current"));
  return (
    <>
      {bank.busy ? (
        <p role="status">{bank.account?.realm === "sandbox" ? "Checking Plaid Sandbox…" :
          bank.progress ? `Checked ${bank.progress.done} of ${bank.progress.total} accounts` : "Refreshing…"}</p>
      ) : ready && bank.account?.realm === "sandbox" ? (
        <p role="status">{outcomeText.ready}</p>
      ) : null}
      {bank.error && (
        <p role="alert" className="text-danger">
          {bank.error}
        </p>
      )}
      {!!issues?.length && (
        <ul className="bank-issues" aria-label="Updates needing attention">
          {issues.map(({ name, state }, i) => (
            <li key={i}>
              <b>{name}</b>
              {state === "reconnect" && bank.account?.realm === "production"
                ? "Bank authorization needs attention. Keep this connection."
                : outcomeText[state]}
            </li>
          ))}
        </ul>
      )}
      {!!banks?.length && (
        <section className="bank-updates">
          {bank.account?.realm==="production" && <p className="mb-3 text-sm leading-relaxed">
            Refresh checks Plaid for new activity. Open an account to see when Plaid last heard from the bank.
          </p>}
          <h3>Last saved on this iPhone</h3>
          {savedTogether && <LastSaved value={firstUpdate} />}
          <ul>
            {banks.map((item) => (
              <li key={item.id}>
                <span>{item.institutionName ?? "Linked account"}</span>
                {savedTogether ? (
                  <span>
                    {item.accounts} {item.accounts === 1 ? "account" : "accounts"}
                  </span>
                ) : (
                  <LastSaved value={item.lastSyncedAt} />
                )}
                {item.status !== "good" ? (
                  <span className="text-alert">Check bank access</span>
                ) : (
                  <SyncProgress item={item} />
                )}
              </li>
            ))}
          </ul>
        </section>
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
