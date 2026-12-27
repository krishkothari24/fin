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
import { Link } from "react-router";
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
      ["dashboard", SlidersHorizontal, "Customize home", "Choose and reorder widgets"],
      ["alerts", Bell, "Alerts", "Review items that need attention"],
      ["assistant", Sparkles, "AI & memory", "Ask Fin and saved preferences"],
      ["connected", Landmark, "Bank connections", "Manage Plaid connections and sync"],
      ["restore", DatabaseBackup, "Backup & restore", "Save or open an encrypted copy"],
      ["profile", UserRound, "Profile", personal ? session?.user.email : "Sample data"],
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
                  <small className="truncate">{note}</small>
                </span>
                <ChevronRight size={17} />
              </Link>
            ))}
        </div>
        <p className="settings-note">
          <CloudOff size={16} />
          {personal
            ? "Financial history is saved on this iPhone."
            : "Your changes to sample data are temporary."}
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
          <section className="panel grid gap-3 p-4">
            <h2>Accounts on this iPhone</h2>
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
                <button
                  className="btn text-danger"
                  disabled={busy || bank.busy || (i.source === "plaid" && bank.isLinked(i.institutionName))}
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
              </div>
            ))}
          </section>
        )}
        {status}
      </div>
    );
  if (tab === "restore")
    return (
      <div className="grid gap-4">
        {status}
        <PhoneCopy workspace={workspace} />
        <form className="panel grid gap-3 p-4" onSubmit={restore}>
          <h2>Restore</h2>
          <p>
            Choose a .finphone file from a Mac or iPhone. Restore replaces accounts and transactions in this
            profile and locks Fin. Save an encrypted copy of your current data first.
          </p>
          <input className="input w-full" aria-label="Fin backup" type="file" name="copy" required />
          <input
            className="input"
            aria-label="Backup password for restore"
            type="password"
            name="password"
            autoComplete="off"
            required
            placeholder="Backup password"
          />
          <button disabled={busy || bank.busy} className="btn">
            Restore and lock
          </button>
        </form>
      </div>
    );
  return (
    <div className="grid gap-4">
      <section className="panel grid gap-2 p-4">
        <h2>Fin account</h2>
        <p className="break-all">{session?.user.email}</p>
        <p>
          Fin locks when you leave or after five minutes of inactivity. Your history is excluded from iCloud
          backups. Save a copy before changing phones or removing Fin.
        </p>
        <p>
          Signing out keeps your history on this iPhone. Sign back in with the same Google account to see it
          again.
        </p>
        <button className="btn" disabled={busy} onClick={signOut}>
          Lock Fin
        </button>
        <button className="btn" disabled={busy} onClick={() => void run(signOutAccount)}>
          Sign out
        </button>
        {status}
      </section>
      <Link className="panel row p-4" to="/settings?tab=restore">
        <span>Backup &amp; restore</span>
        <ChevronRight size={17} />
      </Link>
      <section className="panel grid gap-3 p-4">
        <h2>Erase local data</h2>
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
      </section>
    </div>
  );
}
