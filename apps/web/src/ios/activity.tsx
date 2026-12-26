import { useEffect, useRef, useState, type FormEvent } from "react";
import { PLAID_PRIMARY_CATEGORIES } from "@fin/shared";
import { CategoryIcon } from "@/components/category-icon";
import { FormField } from "@/components/ui/form-field";
import { categoryLabel } from "@/lib/categories";
import { formatDate, signedTransactionAmount } from "@/lib/format";
import { ledger, workspaceError, type LedgerActivity, type LedgerOverview } from "./ledger";

export function ActivityList({ transactions, edit }: {
  transactions: LedgerActivity[];
  edit?: (transaction: LedgerActivity) => void;
}) {
  if (!transactions.length) return <p>No transactions yet.</p>;
  return (
    <ul className="ios-list">
      {transactions.map((tx) => {
        const { id, name, date, amount, currency, category, pending } = tx;
        const row = <>
          <span className="ios-activity-name">
            {category && <CategoryIcon category={category} />}
            <span>{name}<time dateTime={date}>{formatDate(date)}{pending ? " · Pending" : ""}</time></span>
          </span>
          <strong>{signedTransactionAmount(amount, currency).text}</strong>
        </>;
        return edit ? (
          <li className="ios-editable-row" key={id}>
            <button className="ios-activity-entry" type="button" onClick={() => edit(tx)}>{row}</button>
          </li>
        ) : <li key={id}>{row}</li>;
      })}
    </ul>
  );
}

export function ActivityRegister({ accounts, onUpdated }: {
  accounts: LedgerOverview["accounts"];
  onUpdated: (overview: LedgerOverview) => void;
}) {
  const [accountId, setAccountId] = useState("");
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof ledger.activity>> | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<LedgerActivity | null>(null);

  useEffect(() => {
    let active = true;
    void ledger.activity({ accountId: accountId || undefined, offset: page * 25 }).then(
      (rows) => { if (active) setResult(rows); },
      (failure: unknown) => { if (active) setError(workspaceError(failure)); },
    );
    return () => { active = false; };
  }, [accountId, page, retry]);

  function changePage(next: number) {
    setResult(null);
    setError("");
    setPage(next);
  }

  if (editing) return <TransactionDetail key={editing.id} tx={editing} close={() => setEditing(null)} saved={(overview) => {
    setEditing(null);
    onUpdated(overview);
    setResult(null);
    setRetry((attempt) => attempt + 1);
  }} />;

  return (
    <section className="ios-form" aria-labelledby="activity-register">
      <h2 id="activity-register">Transaction history</h2>
      <FormField label="Account">
        <select className="input" value={accountId} onChange={(event) => {
          setAccountId(event.target.value);
          changePage(0);
        }}>
          <option value="">All accounts</option>
          {accounts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </FormField>
      {error ? (
        <>
          <p role="alert" className="ios-error">{error}</p>
          <button className="btn" type="button" onClick={() => {
            setError("");
            setRetry((attempt) => attempt + 1);
          }}>Retry</button>
        </>
      ) : result ? (
        <>
          <ActivityList transactions={result.transactions} edit={setEditing} />
          {(page > 0 || result.hasMore) && (
            <div className="ios-actions">
              <button className="btn" type="button" disabled={page === 0} onClick={() => changePage(page - 1)}>Newer</button>
              <button className="btn" type="button" disabled={!result.hasMore} onClick={() => changePage(page + 1)}>Older</button>
            </div>
          )}
        </>
      ) : <p role="status">Loading transactions…</p>}
    </section>
  );
}

function TransactionDetail({ tx, close, saved }: {
  tx: LedgerActivity;
  close: () => void;
  saved: (overview: LedgerOverview) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const fields = new FormData(event.currentTarget);
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const tags = [...new Set(String(fields.get("tags") ?? "").split(",").map((tag) => tag.trim()).filter(Boolean))];
      if (tags.length > 20 || tags.some((tag) => tag.length > 30)) {
        throw new Error("Enter up to 20 tags of 30 characters each.");
      }
      saved(await ledger.updateDetail({
        id: tx.id,
        categoryOverride: String(fields.get("category") ?? "") || null,
        note: String(fields.get("note") ?? "").trim() || null,
        tags,
      }));
    } catch (failure) {
      setError(workspaceError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="ios-form" onSubmit={(event) => void submit(event)} aria-labelledby="transaction-detail">
      <h2 id="transaction-detail">{tx.name}</h2>
      <p>{formatDate(tx.date)} · {signedTransactionAmount(tx.amount, tx.currency).text}</p>
      <fieldset disabled={busy}>
        <FormField label="Category">
          <select className="input" name="category" defaultValue={tx.categoryOverride ?? ""}>
            <option value="">Use statement category</option>
            {PLAID_PRIMARY_CATEGORIES.map((category) => <option key={category} value={category}>{categoryLabel(category)}</option>)}
          </select>
        </FormField>
        <FormField label="Note"><textarea className="input" name="note" defaultValue={tx.note ?? ""} maxLength={2000} rows={3} /></FormField>
        <FormField label="Tags, separated by commas"><input className="input" name="tags" defaultValue={tx.tags?.join(", ")} /></FormField>
        <div className="ios-actions">
          <button className="primary" type="submit">{busy ? "Saving…" : "Save"}</button>
          <button className="btn" type="button" onClick={close}>Cancel</button>
        </div>
      </fieldset>
      {error && <p role="alert" className="ios-error">{error}</p>}
    </form>
  );
}
