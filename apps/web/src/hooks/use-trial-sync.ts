import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-error";
import { localSession } from "@/lib/local";
import { useToast } from "./use-toast";

type SyncResult = { queued: number; recent: number; busy: number; needsAttention: number; failed: number };
const mutationKey = ["trial-sync-all"];

export function useTrialSyncPending() {
  return useIsMutating({ mutationKey }) > 0;
}

export function useTrialSync() {
  const client = useQueryClient();
  const { showToast } = useToast();
  return useMutation({
    mutationKey,
    // Do not replay an offline request when a different session comes online.
    networkMode: "always",
    retry: false,
    gcTime: 0,
    onMutate: () => localSession()?.user,
    mutationFn: (trigger: "manual" | "unlock") => api.post<SyncResult>("/items/sync-all", { trigger }),
    onSuccess: async ({ queued, failed, needsAttention, busy }, trigger, user) => {
      if (!user || user !== localSession()?.user) return;
      if (failed) {
        showToast("Some connections couldn’t sync. Review them in Connected Accounts.");
      } else if (queued) {
        const count = queued === 1 ? "1 connection" : `${queued} connections`;
        showToast(`Sync queued for ${count}.` + (needsAttention ? " Some connections need attention." : ""));
      } else if (trigger === "manual") {
        showToast(busy ? "Sync is already in progress." : "Check your connections in Settings.");
      }
      if (queued || failed || busy) await client.invalidateQueries({ queryKey: ["items"] });
    },
    onError: (error, _trigger, user) => {
      if (!user || user !== localSession()?.user) return;
      const code = error instanceof ApiRequestError && error.body.statusCode;
      showToast(
        code === 429
          ? "Please wait a minute before syncing again."
          : code === 409
            ? "Sync is already in progress."
            : "Couldn’t start sync. Your saved data is available. Try Sync all later.",
      );
    },
  });
}
