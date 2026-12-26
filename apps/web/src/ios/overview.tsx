import { formatMoney, money } from "@/lib/format";
import { ActivityList } from "./activity";
import type { LedgerOverview } from "./ledger";

export function Overview({ data }: { data: LedgerOverview }) {
  return (
    <>
      <section className="ios-balance" aria-labelledby="cash-balance">
        <h2 id="cash-balance">Cash balance</h2>
        <p>{money(data.cashBalance)}</p>
      </section>
      <section className="ios-section" aria-labelledby="workspace-accounts">
        <h2 id="workspace-accounts">Accounts</h2>
        {data.accounts.length === 0 ? <p>No accounts yet.</p> : (
          <ul className="ios-list">
            {data.accounts.map(({ id, name, currentBalance, currency, type }) => (
              <li key={id}>
                <span>{name}</span>
                <strong>{currentBalance == null ? "—" : formatMoney(type === "credit" ? -Number(currentBalance) : currentBalance, currency)}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="ios-section" aria-labelledby="workspace-activity">
        <h2 id="workspace-activity">Recent activity</h2>
        <ActivityList transactions={data.transactions} />
      </section>
    </>
  );
}
