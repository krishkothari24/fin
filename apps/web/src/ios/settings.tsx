import { useContext, useState, type FormEvent } from "react";
import {
  Bell,
  ChevronRight,
  CloudOff,
  DatabaseBackup,
  Landmark,
  SlidersHorizontal,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { PhoneCopy } from "@/components/phone-copy";
import { useAuth } from "@/hooks/use-auth";
import { useItems } from "@/lib/queries";
import { api } from "@/lib/api";
import { decryptCopy } from "@/lib/phone-backup";
import { DeviceContext } from "./context";
import { Assistant, Connected } from "./connected";
import { workspaceError } from "./ledger";

export function DeviceSettings({ tab }: { tab: string }) {
  const { workspace, personal, bank, signOutAccount, erase } = useContext(DeviceContext)!;
  const { signOut, session } = useAuth();
  const { data: items } = useItems();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const [restoring, setRestoring] = useState(params.get("action") === "open" || bank.needsRestore);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function run(fn: () => Promise<void>) {
    if (busy || bank.busy) return;
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(workspaceError(e));
    } finally {
      setBusy(false);
    }
  }
  function restore(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    void run(async () => {
      const file = fields.get("copy");
      if (!(file instanceof File) || file.size > 86000000) throw Error("Choose a Fin backup under 86 MB.");
      const payload = await decryptCopy(await file.text(), String(fields.get("password")));
      if (!form.isConnected) return;
      if (
        !window.confirm(
          "Replace this profile’s financial data with the selected backup? This cannot be undone.",
        )
      )
        return;
      await workspace.replace(payload);
      await signOut();
    });
  }
  if (tab === "index") {
    const options = [
      ["profile", UserRound, "Profile", personal ? session?.user.email : "Sample data"],
      [
        "connected",
        Landmark,
        "Bank connections",
        bank.needsRestore ? "Restore to resume sync" : bank.error ? "Check sync" : "",
      ],
      ["restore", DatabaseBackup, "Backup & restore"],
      ["dashboard", SlidersHorizontal, "Customize home"],
      ["alerts", Bell, "Alerts"],
      ["assistant", Sparkles, "AI & memory"],
    ] as const;
    return (
      <>
        <div className="panel first-options">
          {options
            .filter(([id]) => personal || !["restore", "connected"].includes(id))
            .map(([id, Icon, title, note]) => (
              <Link key={id} to={"/settings?tab=" + id}>
                <span>
                  <Icon size={20} />
                </span>
                <span className="min-w-0">
                  <b>{title}</b>
                  {note && <small className="truncate">{note}</small>}
                </span>
                <ChevronRight size={17} />
              </Link>
            ))}
        </div>
        <p className="settings-note">
          <CloudOff size={16} />
          {personal ? "Financial history is saved on this iPhone." : "Sample changes reset when you leave."}
        </p>
      </>
    );
  }
  if (tab === "assistant") return <Assistant />;
  if (!personal)
    return (
      <section className="panel space-y-3 p-4">
        <h2>Sample data</h2>
        <p>
          These accounts are fictional. Changes disappear when you leave. Sign in to add your own accounts.
        </p>
        <button className="btn" onClick={signOut}>
          Leave sample
        </button>
      </section>
    );
  const status = message && (
    <p role="alert" className="text-danger">
      {message}
    </p>
  );
  if (tab === "connected")
    return (
      <div className="space-y-4">
        <Connected />
        {!!items?.length && (
          <details className="panel p-4">
            <summary className="font-semibold">Manage saved accounts</summary>
            <p>Removing an institution erases its saved accounts and edits from this profile.</p>
            {items?.map((i) => (
              <div key={i.id} className="row gap-2 border-t pt-2">
                <div>
                  {i.institutionName ?? "Account"}
                  <p className="muted">
                    {i.accounts} {i.accounts === 1 ? "account" : "accounts"} ·{" "}
                    {i.source === "plaid" ? "Linked" : "Manual"}
                  </p>
                </div>
                {!(i.source === "plaid" && bank.isLinked(i.institutionName)) && (
                  <button
                    className="btn text-danger"
                    disabled={busy || bank.busy}
                    onClick={() =>
                      void run(async () => {
                        if (!window.confirm("Erase this institution and all its activity from this iPhone?"))
                          return;
                        await api.delete("/items/" + i.id);
                        await client.invalidateQueries();
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </details>
        )}
        {status}
      </div>
    );
  if (tab === "restore")
    return (
      <div className="grid gap-4">
        <div className="phone-segment backup-choice" role="group" aria-label="Backup action">
          {["Save a copy", "Restore"].map((label, i) => (
            <button
              key={label}
              type="button"
              aria-pressed={restoring === !!i}
              disabled={busy}
              onClick={() => {
                setMessage("");
                setRestoring(!!i);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {restoring ? (
          <form className="panel grid gap-4 p-4" onSubmit={restore}>
            <h2>Restore a backup</h2>
            <p>Choose a .finphone file from Files and enter the password you used to save it.</p>
            <label>
              Fin backup
              <input className="input mt-1 w-full" type="file" name="copy" required />
            </label>
            <label>
              Backup password
              <input
                className="input mt-1 w-full"
                aria-label="Backup password for restore"
                type="password"
                name="password"
                autoComplete="off"
                required
              />
            </label>
            <div className="restore-warning">
              <strong>This replaces your data on this iPhone.</strong>
              <p>
                Save a copy first to keep your current accounts, history and edits. Fin locks after restoring.
              </p>
            </div>
            {status}
            <button disabled={busy || bank.busy} className="primary">
              {busy ? "Opening backup…" : bank.busy ? "Waiting for sync…" : "Restore and lock"}
            </button>
          </form>
        ) : (
          <PhoneCopy workspace={workspace} />
        )}
      </div>
    );
  return (
    <div className="grid gap-4">
      <section className="panel grid gap-2 p-4">
        <h2>Fin account</h2>
        <p className="break-all">{session?.user.email}</p>
        <p>Fin locks when you leave or after five minutes of inactivity.</p>
        <p>Sign back in with the same Google account to see your history on this iPhone.</p>
        <button className="btn" disabled={busy} onClick={signOut}>
          Lock Fin
        </button>
        <button className="btn" disabled={busy} onClick={() => void run(signOutAccount)}>
          Sign out
        </button>
        {status}
      </section>
      <Link className="panel row p-4" to="/settings?tab=restore">
        <span>
          Backup &amp; restore
          <small className="block mt-1">
            History stays off iCloud. Save a copy before switching phones or deleting Fin.
          </small>
        </span>
        <ChevronRight size={17} />
      </Link>
      <details className="panel p-4">
        <summary className="text-danger font-semibold">Erase local data</summary>
        <p>
          Erases this profile’s accounts, activity and settings from this iPhone. Your bank connections and
          sign-in remain active. Save a backup before erasing. You’ll need it to restore your edits and resume
          sync for accounts transferred from your Mac.
        </p>
        <button
          className="btn text-danger"
          disabled={busy || bank.busy}
          onClick={() =>
            void run(async () => {
              if (
                window.confirm(
                  "Permanently erase this profile’s saved data on this iPhone? Save a backup first if you want to keep it.",
                )
              ) {
                await erase();
              }
            })
          }
        >
          Erase this profile’s local data
        </button>
      </details>
    </div>
  );
}
