import { useRef, useState, type FormEvent } from "react";
import { FormField } from "@/components/ui/form-field";
import { formatDate, signedTransactionAmount } from "@/lib/format";
import { ledger, workspaceError, type ImportCounts, type LedgerImport, type LedgerOverview } from "./ledger";
import { readStatement, statementEntries } from "./statement";

export function StatementImport({
  accounts, cancel, onSave,
}: {
  accounts: LedgerOverview["accounts"];
  cancel: () => void;
  onSave: (overview: LedgerOverview, counts: ImportCounts) => void;
}) {
  const [statement, setStatement] = useState<Awaited<ReturnType<typeof readStatement>> | null>(null);
  const [preview, setPreview] = useState<{ request: LedgerImport; counts: ImportCounts } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  async function perform(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(workspaceError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!statement || preview) return;
    const fields = new FormData(event.currentTarget);
    const accountId = String(fields.get("account") ?? "");
    const source = statement.sources.find(({ value }) => value === fields.get("source"));
    if (!source) return;
    await perform(async () => {
      const request = {
        accountId,
        entries: statementEntries(source.csv, accountId, !statement.ofx && fields.get("positive") === "on"),
      };
      setPreview({ request, counts: await ledger.previewImport(request) });
    });
  }

  return (
    <form className="ios-form" aria-labelledby="statement-import-title" onSubmit={(event) => void review(event)}>
      <h2 id="statement-import-title">Import a statement</h2>
      {preview ? (
        <>
          <p>{preview.counts.added} new · {preview.counts.duplicates} already imported</p>
          <p>To {accounts.find(({ id }) => id === preview.request.accountId)?.name}</p>
          <ul className="ios-list">
            {preview.request.entries.slice(0, 5).map((entry) => (
              <li key={entry.key}>
                <span>{entry.name}<time dateTime={entry.date}>{formatDate(entry.date)}</time></span>
                <strong>{signedTransactionAmount(entry.amount, "USD").text}</strong>
              </li>
            ))}
          </ul>
          <div className="ios-actions">
            <button className="primary" type="button" disabled={busy || preview.counts.added === 0} onClick={() => void perform(async () => {
              const result = await ledger.applyImport(preview.request);
              onSave(result.overview, result.counts);
            })}>Import transactions</button>
            <button className="btn" type="button" disabled={busy} onClick={() => { setPreview(null); setError(""); }}>Back</button>
          </div>
        </>
      ) : (
        <fieldset disabled={busy}>
          <FormField label="Statement file">
            <input className="input" type="file" accept=".csv,.ofx,.qfx" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              setStatement(null);
              if (file) void perform(async () => setStatement(await readStatement(file)));
            }} />
          </FormField>
          {statement && (
            <>
              <FormField label="Source account">
                <select className="input" name="source">
                  {statement.sources.map(({ label, value }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </FormField>
              <FormField label="Fin cash account">
                <select className="input" name="account">
                  {accounts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </FormField>
              {!statement.ofx && (
                <label className="ios-checkbox">
                  <input type="checkbox" name="positive" /> CSV uses positive amounts for expenses
                </label>
              )}
              {statement.pending > 0 && <p>{statement.pending} pending entries omitted.</p>}
            </>
          )}
          <div className="ios-actions">
            <button className="primary" type="submit" disabled={!statement}>Preview import</button>
            <button className="btn" type="button" onClick={cancel}>Cancel</button>
          </div>
        </fieldset>
      )}
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert" className="ios-error">{error}</p>}
    </form>
  );
}
