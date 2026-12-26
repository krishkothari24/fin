import { useRef, useState, type FormEvent } from "react";
import { currentDay } from "@/lib/format";
import { ActivityRegister } from "./activity";
import { BankSyncPanel } from "./bank-sync";
import { Budgets } from "./budgets";
import { CashFlow } from "./cash-flow";
import { Investments } from "./investments";
import { NetWorth } from "./net-worth";
import { useBankSync } from "./use-bank-sync";
import { dollarsToUnits, ledger, workspaceError, type LedgerOverview } from "./ledger";
import { Overview } from "./overview";
import { StatementImport } from "./statement-import";

export function PersonalWorkspace({ initial }: { initial: LedgerOverview }) {
  const [overview, setOverview] = useState(initial);
  const bank = useBankSync(setOverview);
  const manualAccounts = overview.accounts.filter(({ source }) => source !== "plaid");
  const [editor, setEditor] = useState<"account" | "transaction" | "statement" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [screen, setScreen] = useState<"overview" | "transactions" | "sync" | "cashFlow" | "investments" | "netWorth" | "budgets">("overview");
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || editor === "statement" || inFlight.current) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "");
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const units = dollarsToUnits(String(fields.get("amount") ?? ""));
      if (editor === "transaction" && units <= 0) throw new Error("Enter an amount greater than zero.");
      const next = editor === "account"
        ? await ledger.addAccount({ name, openingUnits: units })
        : await ledger.addTransaction({
            accountId: String(fields.get("account") ?? ""),
            name,
            date: String(fields.get("date") ?? ""),
            amountUnits: fields.get("direction") === "in" ? -units : units,
          });
      setOverview(next);
      setEditor(null);
    } catch (failure) {
      setError(workspaceError(failure));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function openEditor(next: typeof editor) {
    setError("");
    setNotice("");
    setEditor(next);
  }

  const back = () => setScreen("overview");
  if (screen === "sync") return <BankSyncPanel bank={bank} close={back} />;
  if (screen !== "overview") return (
    <>
      <button className="ios-back" type="button" onClick={back}>Back to overview</button>
      {screen === "transactions" && <ActivityRegister accounts={overview.accounts} onUpdated={setOverview} />}
      {screen === "cashFlow" && <CashFlow revision={overview} />}
      {screen === "investments" && <Investments revision={overview} />}
      {screen === "netWorth" && <NetWorth revision={overview} />}
      {screen === "budgets" && <Budgets revision={overview} />}
    </>
  );

  return (
    <>
      {editor === null ? (
        <div className="ios-actions">
          <button className="btn" type="button" onClick={() => openEditor("account")}>Add cash account</button>
          <button className="btn" type="button" disabled={manualAccounts.length === 0} onClick={() => openEditor("transaction")}>
            Add transaction
          </button>
          <button className="btn" type="button" disabled={manualAccounts.length === 0} onClick={() => openEditor("statement")}>
            Import statement
          </button>
          <button className="btn" type="button" onClick={() => setScreen("transactions")}>View transactions</button>
          <button className="btn" type="button" onClick={() => setScreen("cashFlow")}>Cash flow</button>
          <button className="btn" type="button" onClick={() => setScreen("investments")}>Investments</button>
          <button className="btn" type="button" onClick={() => setScreen("netWorth")}>Net worth</button>
          <button className="btn" type="button" onClick={() => setScreen("budgets")}>Budgets</button>
          <button className="btn" type="button" onClick={() => setScreen("sync")}>{bank.busy ? "Syncing banks…" : "Bank sync"}</button>
        </div>
      ) : editor === "statement" ? (
        <StatementImport accounts={manualAccounts} cancel={() => openEditor(null)} onSave={(next, counts) => {
          setOverview(next);
          openEditor(null);
          setNotice(`${counts.added} imported · ${counts.duplicates} already imported`);
        }} />
      ) : (
        <form className="ios-form" onSubmit={(event) => void submit(event)} aria-labelledby="editor-title">
          <h2 id="editor-title">{editor === "account" ? "Add cash account" : "Add transaction"}</h2>
          {editor === "account" && <p>Use the balance before the first transaction you plan to add or import.</p>}
          <fieldset disabled={saving}>
            <label>
              {editor === "account" ? "Account name" : "Description"}
              <input className="input" name="name" maxLength={120} required autoComplete="off" />
            </label>
            {editor === "transaction" && (
              <>
                <label>
                  Account
                  <select className="input" name="account" required>
                    {manualAccounts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </label>
                <label>
                  Date
                  <input className="input" type="date" name="date" defaultValue={currentDay()} max={currentDay()} required />
                </label>
                <label>
                  Direction
                  <select className="input" name="direction">
                    <option value="out">Money out</option>
                    <option value="in">Money in</option>
                  </select>
                </label>
              </>
            )}
            <label>
              {editor === "account" ? "Opening balance (USD)" : "Amount (USD)"}
              <input className="input" name="amount" type={editor === "account" ? "text" : "number"}
                step={editor === "transaction" ? "0.01" : undefined}
                min={editor === "transaction" ? "0.01" : undefined}
                inputMode={editor === "account" ? "text" : "decimal"} required autoComplete="off" />
            </label>
            <div className="ios-actions">
              <button className="primary" type="submit">{saving ? "Saving…" : "Save"}</button>
              <button className="btn" type="button" onClick={() => openEditor(null)}>Cancel</button>
            </div>
          </fieldset>
          {error && <p role="alert" className="ios-error">{error}</p>}
        </form>
      )}
      {notice && <p role="status">{notice}</p>}
      {bank.error && <p role="status" className="ios-error">{bank.error}</p>}
      <Overview data={overview} />
    </>
  );
}
