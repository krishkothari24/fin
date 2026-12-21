import { useContext } from "react";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useTrialSync, useTrialSyncPending } from "@/hooks/use-trial-sync";
import { LocalLinkContext } from "@/hooks/local-link-context";
import { isLocal } from "@/lib/local";
import type { ItemSummary } from "@/lib/queries";

export function SyncAll({ items, disabled }: { items: ItemSummary[]; disabled?: boolean }) {
  const { session } = useAuth();
  const link = useContext(LocalLinkContext);
  const sync = useTrialSync();
  const pending = useTrialSyncPending();
  if (!isLocal || session?.user.localTrial !== "guided" || session.user.localPlaid !== "production")
    return null;
  const linked = items.filter((i) => i.source === "plaid" && i.accounts > 0);
  if (!linked.length) return null;
  const available = linked.filter((i) => i.status !== "login_required");
  const syncing = pending || available.some((i) => i.progress.some((p) => p.state === "syncing"));
  const ready = available.some((i) => !i.progress.some((p) => p.state === "waiting"));
  return (
    <button
      type="button"
      className="btn inline-flex shrink-0 items-center gap-2 disabled:opacity-60"
      disabled={disabled || syncing || !ready || link?.starting || link?.connecting}
      aria-busy={syncing}
      onClick={() => sync.mutate("manual")}
      title="Check for data Plaid has already collected for your connected accounts"
    >
      <RefreshCw size={15} aria-hidden="true" className={syncing ? "motion-safe:animate-spin" : ""} />
      {syncing ? "Syncing…" : "Sync all"}
    </button>
  );
}
