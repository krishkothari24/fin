import {DeviceContext} from "@/ios/context";
import { useContext, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { useItems } from "@/lib/queries";
import { useReauth } from "@/hooks/use-reauth";
import { useAuth } from "@/hooks/use-auth";
import { isLocal } from "@/lib/local";

export function StatusBanner() {
  const { session } = useAuth();
  const { data: items } = useItems(true);
  const client = useQueryClient();
  const previous = useRef<string | undefined>(undefined);
  const syncState = items
    ?.filter((i) => i.source === "plaid")
    .map((i) => i.id + ":" + i.lastSyncedAt + ":" + JSON.stringify(i.progress))
    .join(",");
  useEffect(() => {
    if (syncState === undefined) return;
    if (previous.current !== undefined && previous.current !== syncState) {
      void client.invalidateQueries({
        predicate: (q) => q.queryKey[0] !== "items" && q.queryKey[0] !== "dashboard-config",
      });
    }
    previous.current = syncState;
  }, [client, syncState]);
  const { reauth, preparingItemId, activeItemId } = useReauth();

  const bank=useContext(DeviceContext)?.bank;
  if(bank&&(bank.error||bank.outcomes?.some(o=>o.state!=="ready"))){
    return <Link role="status" className="block bg-alert/10 px-4 py-2 text-xs text-alert" to="/settings?tab=connected">
      {bank.busy?"Syncing test accounts…":"Sync incomplete. Showing saved balances"} · Review connections →
    </Link>;
  }
  const troubled = items?.find((item) => item.status !== "good");
  if (!troubled) {
    const pending = items?.find(
      (item) =>
        item.source === "plaid" &&
        item.progress.some((p) => ["partial", "waiting", "error"].includes(p.state)),
    );
    if (!pending) return null;
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-alert/20 bg-alert/10 px-5 py-2 text-xs text-alert"
      >
        <span>
          History from {pending.institutionName ?? "a linked account"} is incomplete. Some totals may change.
        </span>
        <Link className="text-link" to="/settings?tab=connected">
          View sync status →
        </Link>
      </div>
    );
  }

  if (troubled.status === "error" || (isLocal && !session?.user.localPlaid))
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-alert/20 bg-alert/10 px-5 py-2 text-alert"
      >
        <span>Couldn’t refresh {troubled.institutionName ?? "an account"}. Balances may be out of date.</span>
        <Link className="text-link" to="/settings?tab=connected">
          Review connections →
        </Link>
      </div>
    );
  const reauthing = preparingItemId === troubled.id || activeItemId === troubled.id;

  return (
    <div className="flex items-center justify-between gap-4 border-b border-alert/20 bg-alert/10 px-7 py-2.5">
      <div className="flex items-center gap-2">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-alert" />
        <p className="text-[13px] font-medium text-alert">
          {troubled.institutionName ?? "An account"} needs to be reconnected — its data may be out of date.
        </p>
      </div>
      <button
        type="button"
        disabled={reauthing}
        onClick={() => reauth(troubled.id)}
        className="shrink-0 rounded-md bg-alert px-3 py-1.5 text-[12.5px] font-semibold text-bg hover:opacity-90 disabled:opacity-60"
      >
        {reauthing ? "Preparing…" : "Reconnect"}
      </button>
    </div>
  );
}
