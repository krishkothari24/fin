import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ManualAssetKind } from "@fin/shared";
import { FormField } from "@/components/ui/form-field";
import { money } from "@/lib/format";
import {
  ASSET_CATEGORIES, CATEGORY_LABELS, LIABILITY_CATEGORIES, manualAssetFormSchema,
} from "@/lib/schemas/manual-asset";
import { ledger, workspaceError, type LedgerNetWorth, type LocalManualAsset } from "./ledger";

interface Editor {
  kind: ManualAssetKind;
  entry?: LocalManualAsset;
}

export function NetWorth({ revision }: { revision: object }) {
  const [data, setData] = useState<LedgerNetWorth>();
  const [editor, setEditor] = useState<Editor>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void ledger.netWorth().then(
      (snapshot) => { if (active) { setData(snapshot); setError(""); } },
      (failure: unknown) => { if (active) setError(workspaceError(failure)); },
    );
    return () => { active = false; };
  }, [revision]);

  return (
    <section className="ios-section" aria-labelledby="ios-net-worth">
      <h2 id="ios-net-worth">Net worth</h2>
      {error ? <p className="ios-error" role="alert">{error}</p> : data ? (
        <>
          <dl className="ios-list ios-cash-totals">
            <div><dt>Net worth</dt><dd>{money(data.netWorth)}</dd></div>
            <div><dt>Assets</dt><dd>{money(data.assets)}</dd></div>
            <div><dt>Liabilities</dt><dd>{money(data.liabilities)}</dd></div>
          </dl>
          {!!data.balances.length && (
            <>
              <h3 className="ios-section">Account balances</h3>
              <ul className="ios-list">
                {data.balances.map(({ id, name, balance, debt }) => (
                  <li key={id}><span>{name}</span><strong>{balance == null ? "—" : money(debt ? -Number(balance) : balance)}</strong></li>
                ))}
              </ul>
            </>
          )}
          <h3 className="ios-section">Manual assets and liabilities</h3>
          {editor ? (
            <AssetEditor key={editor.entry?.id ?? editor.kind} editor={editor} cancel={() => setEditor(undefined)} save={(snapshot) => {
              setData(snapshot);
              setEditor(undefined);
            }} />
          ) : (
            <>
              <div className="ios-actions">
                <button className="btn" type="button" onClick={() => setEditor({ kind: "asset" })}>Add asset</button>
                <button className="btn" type="button" onClick={() => setEditor({ kind: "liability" })}>Add liability</button>
              </div>
              {data.manual.length ? (
                <ul className="ios-list">
                  {data.manual.map((entry) => (
                    <li key={entry.id} className="ios-editable-row">
                      <button className="ios-activity-entry" type="button" onClick={() => setEditor({ kind: entry.kind, entry })}>
                        <span><strong>{entry.name}</strong><span className="ios-investment-account">{CATEGORY_LABELS[entry.category]}</span></span>
                        <strong>{money(entry.kind === "liability" ? -Number(entry.currentValue) : entry.currentValue)}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p>No manual assets or liabilities.</p>}
            </>
          )}
        </>
      ) : <p role="status">Loading net worth…</p>}
    </section>
  );
}

function AssetEditor({ editor, cancel, save }: {
  editor: Editor;
  cancel: () => void;
  save: (snapshot: LedgerNetWorth) => void;
}) {
  const { entry, kind } = editor;
  const categories = kind === "asset" ? ASSET_CATEGORIES : LIABILITY_CATEGORIES;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const inFlight = useRef(false);

  async function perform(action: () => Promise<LedgerNetWorth>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      save(await action());
    } catch (failure) {
      setError(workspaceError(failure));
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = manualAssetFormSchema.safeParse({
      ...Object.fromEntries(new FormData(event.currentTarget)),
      kind,
    });
    if (!checked.success) {
      setError(checked.error.issues[0].message);
      return;
    }
    const { notes, ...values } = checked.data;
    void perform(() => ledger.saveManualAsset({ ...values, id: entry?.id, notes: notes?.trim() || null }));
  }

  return (
    <form className="ios-form" onSubmit={submit} aria-labelledby="ios-asset-editor">
      <h3 id="ios-asset-editor">{entry ? "Edit " + entry.name : "Add " + (kind === "asset" ? "an asset" : "a liability")}</h3>
      <fieldset disabled={busy}>
        <FormField label="Name"><input className="input" name="name" required maxLength={100} defaultValue={entry?.name} /></FormField>
        <FormField label="Category">
          <select className="input" name="category" aria-label="Category" defaultValue={entry?.category ?? categories[0]}>
            {categories.map((category) => <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>)}
          </select>
        </FormField>
        <FormField label={kind === "asset" ? "Current value (USD)" : "Amount owed (USD)"}>
          <input className="input" name="currentValue" inputMode="decimal" required defaultValue={entry?.currentValue} />
        </FormField>
        <FormField label="Notes"><textarea className="input" name="notes" rows={3} maxLength={1000} defaultValue={entry?.notes ?? ""} /></FormField>
        <div className="ios-actions">
          <button className="primary" type="submit">Save</button>
          <button className="btn" type="button" onClick={cancel}>Cancel</button>
          {entry && !confirming && <button className="btn" type="button" onClick={() => setConfirming(true)}>Remove</button>}
        </div>
        {entry && confirming && (
          <div className="ios-actions">
            <button className="btn text-danger" type="button" onClick={() => void perform(() => ledger.removeManualAsset({ id: entry.id }))}>Confirm removal</button>
            <button className="btn" type="button" onClick={() => setConfirming(false)}>Keep entry</button>
          </div>
        )}
      </fieldset>
      {error && <p className="ios-error" role="alert">{error}</p>}
    </form>
  );
}
