import { useContext, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Settings2, Unlink2 } from "lucide-react";
import { LocalLinkContext } from "@/hooks/local-link-context";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import type { ItemSummary } from "@/lib/queries";
import { Modal, ModalActions, ModalCancelButton } from "@/components/ui/dialog";

/** Per-account permission changes happen inside Plaid. Revocation affects the entire login. */
export function TrialConnectionActions({
  item,
  disabled = false,
}: {
  item: ItemSummary;
  disabled?: boolean;
}) {
  const link = useContext(LocalLinkContext);
  const client = useQueryClient();
  const { showToast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const disconnect = useMutation({
    mutationFn: () => api.delete(`/items/${item.id}`),
    onSuccess: () => {
      setConfirming(false);
      client.removeQueries({ type: "inactive" });
      void client.invalidateQueries();
      showToast("Institution disconnected.");
    },
  });
  if (!link || item.source !== "plaid") return null;
  const busy = disabled || link.starting || link.connecting || disconnect.isPending;
  const institution = item.institutionName ?? "this institution";
  const action = item.accounts > 1 ? "Disconnect all" : "Disconnect";
  return (
    <>
      {item.accounts > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void link.manageAccounts(item.id)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline disabled:opacity-60"
        >
          <Settings2 size={14} aria-hidden="true" />
          Manage accounts in Plaid
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-muted hover:text-danger disabled:opacity-60"
        onClick={() => {
          disconnect.reset();
          setConfirming(true);
        }}
      >
        <Unlink2 size={13} aria-hidden="true" /> {action}
      </button>
      <Modal
        open={confirming}
        onOpenChange={(open) => {
          if (!disconnect.isPending) setConfirming(open);
        }}
        title={`Disconnect ${institution}?`}
        description={
          item.accounts > 1
            ? `This revokes Plaid access for all ${item.accounts} accounts under this login.`
            : "This revokes Plaid access for this login."
        }
      >
        <div className="space-y-3 text-sm leading-relaxed text-text-secondary">
          {item.accounts > 1 && (
            <p>
              To remove just one account, cancel and choose <strong>Manage accounts in Plaid</strong>.
            </p>
          )}
          {item.accounts > 0 && (
            <p>
              Fin will permanently delete the linked transactions, notes, holdings and balance history. Your
              actual financial accounts stay open.
            </p>
          )}
          {disconnect.error && (
            <p role="alert" className="text-danger">
              {disconnect.error.message}
            </p>
          )}
        </div>
        <ModalActions>
          {!disconnect.isPending && <ModalCancelButton>Cancel</ModalCancelButton>}
          <button
            type="button"
            disabled={busy}
            onClick={() => disconnect.mutate()}
            className="rounded-lg bg-danger px-4 py-2.5 text-[13px] font-semibold text-bg disabled:opacity-60"
          >
            {disconnect.isPending ? "Disconnecting…" : action}
          </button>
        </ModalActions>
      </Modal>
    </>
  );
}
