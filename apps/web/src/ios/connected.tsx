import { useContext } from "react";
import { Link } from "react-router";
import { DeviceContext } from "./context";
import { BankSyncPanel } from "./bank-sync";

export function Connected() {
  const { bank } = useContext(DeviceContext)!;
  const { account, busy } = bank;
  return (
    <section className="panel grid gap-3 p-4">
      <h2>Plaid Sandbox</h2>
      <p>
        Test banks only. Balances and transactions save on this iPhone. Fin
        stores the encrypted connection in Supabase so you can sync without a
        Mac.
      </p>
      {account && (
        <>
          {!account.connections.some((c) => c.demo) && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => void bank.connect("demo")}
            >
              Connect test bank
            </button>
          )}
          <details>
            <summary className="cursor-pointer text-link">
              Choose a bank in Plaid Link
            </summary>
            <p className="my-2">
              Choose First Platypus Bank. Use <code>user_good</code> and{" "}
              <code>pass_good</code>. Never enter real bank credentials here.
            </p>
            <button
              disabled={busy}
              className="btn"
              onClick={() => void bank.connect("link")}
            >
              Open Plaid Link
            </button>
          </details>
          {account.connections.map((c) => (
            <article
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
            >
              <strong>
                {c.demo ? "Test bank" : "Plaid Link"} · {c.id.slice(-6)}
              </strong>
              <button
                className="btn text-danger"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "Disconnect this test bank? Its saved history stays on this iPhone until you remove it below.",
                    )
                  )
                    void bank.disconnect(c.id);
                }}
              >
                {c.removing ? "Retry disconnect" : "Disconnect"}
              </button>
            </article>
          ))}
        </>
      )}
      <BankSyncPanel bank={bank} />
      {!!bank.outcomes?.some((o) => o.state === "ready") && (
        <div className="flex flex-wrap gap-4">
          <Link className="text-link" to="/accounts">
            View accounts
          </Link>
          <Link className="text-link" to="/transactions">
            View transactions
          </Link>
        </div>
      )}
    </section>
  );
}

export function Assistant() {
  return (
    <section className="panel grid gap-3 p-4">
      <h2>Ask Fin</h2>
      <p>
        Built-in answers work offline. Fin calculates amounts and shows
        supporting records on this iPhone. Saved preferences are included in
        encrypted backups.
      </p>
      <Link className="text-link" to="/ask">
        Ask Fin
      </Link>
    </section>
  );
}
