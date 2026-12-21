import { LastUpdated, SyncProgress } from "@/components/sync-progress";
import { SyncAll } from "@/components/sync-all";
import { HistoryCoveragePanel } from "@/components/history-coverage";
import { FileForm } from "./import";
import { TrialConnectionActions } from "@/components/trial-connection-actions";
import { isLocal } from "@/lib/local";
import { Link } from "react-router";
import { useContext, useState } from "react";
import { LocalLinkContext } from "@/hooks/local-link-context";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { trialLinkKinds, type TrialLinkKind, type AccountDto, type DashboardConfig } from "@fin/shared";
import { useAccounts, useDashboardConfig, useItems } from "@/lib/queries";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { usePlaidConnect } from "@/hooks/use-plaid-connect";
import { useAuth } from "@/hooks/use-auth";
import { useReauth } from "@/hooks/use-reauth";
import { useToast } from "@/hooks/use-toast";
import { Modal, ModalActions, ModalCancelButton } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { accountRenameFormSchema } from "@/lib/schemas/account";
import { cn } from "@/lib/utils";

const trialLabels: Record<TrialLinkKind, string> = {
  brokerage: "Link investments",
  bank: "Link bank accounts and cards",
};

const AGGREGATE_QUERY_KEYS = [
  "net-worth",
  "spending",
  "cash-flow",
  "liabilities",
  "holdings",
  "review",
  "portfolio",
  "budgets",
  "recurring",
  "investment-transactions",
  "transactions",
  "goals",
];

export function AccountsRoute() {
  const { session } = useAuth();
  const canLink = (!isLocal && import.meta.env.VITE_BANK_SYNC !== "off") || !!session?.user.localPlaid;
  const { data: items, isLoading: itemsLoading } = useItems();
  const { data: accounts, isLoading: accountsLoading } = useAccounts();
  const trial = !!session?.user.localTrial;
  const localLink = useContext(LocalLinkContext);
  const trialItems = trial ? items?.filter((item) => item.source === "plaid") : undefined;
  const unverified = trialItems?.some((item) => !item.accounts);
  const { data: config } = useDashboardConfig();
  const queryClient = useQueryClient();
  const { connect, starting, connecting } = usePlaidConnect();
  const { reauth, preparingItemId, activeItemId } = useReauth();
  const [collapsedItemIds, setCollapsedItemIds] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<AccountDto | null>(null);
  const [file, setFile] = useState<{ id: string; balances: boolean }>();
  const history = trial && accounts?.find((a) => a.id === file?.id && a.source === "plaid");

  function toggleCollapsed(itemId: string) {
    setCollapsedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  const hiddenIds = new Set(config?.hiddenAccountIds ?? []);

  const toggleHiddenMutation = useMutation({
    mutationFn: ({ id, isHidden }: { id: string; isHidden: boolean }) =>
      api.patch<AccountDto>(`/accounts/${id}`, { isHidden }),
    onMutate: async ({ id, isHidden }) => {
      await queryClient.cancelQueries({ queryKey: ["accounts"] });
      const previous = queryClient.getQueryData<AccountDto[]>(["accounts"]);
      queryClient.setQueryData<AccountDto[]>(["accounts"], (old) =>
        old?.map((a) => (a.id === id ? { ...a, isHidden } : a)),
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(["accounts"], ctx.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      for (const key of AGGREGATE_QUERY_KEYS) queryClient.invalidateQueries({ queryKey: [key] });
    },
  });

  const toggleDashboardHideMutation = useMutation({
    mutationFn: (nextConfig: DashboardConfig) => api.put<DashboardConfig>("/dashboard/config", nextConfig),
    onMutate: async (nextConfig) => {
      await queryClient.cancelQueries({ queryKey: ["dashboard-config"] });
      const previous = queryClient.getQueryData<DashboardConfig>(["dashboard-config"]);
      queryClient.setQueryData(["dashboard-config"], nextConfig);
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(["dashboard-config"], ctx.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["dashboard-config"] }),
  });

  function toggleDashboardHide(accountId: string) {
    if (!config) return;
    const hiddenAccountIds = hiddenIds.has(accountId)
      ? config.hiddenAccountIds.filter((id) => id !== accountId)
      : [...config.hiddenAccountIds, accountId];
    toggleDashboardHideMutation.mutate({ ...config, hiddenAccountIds });
  }

  const groups = (items ?? []).map((item) => ({
    item,
    accounts: (accounts ?? []).filter((a) => a.itemId === item.id),
  }));

  const isLoading = itemsLoading || accountsLoading;

  return (
    <div className="animate-[fadeIn_0.25s_ease]">
      <div className="mb-[22px] flex flex-wrap items-start justify-between gap-4">
        <div className={trialItems?.length ? "min-w-0 flex-1" : undefined}>
          <h1 className="text-[20px] font-bold tracking-[-0.01em] text-text-primary">Accounts</h1>
          <p className="mt-[3px] text-[13px] text-text-muted">
            {trial
              ? trialItems?.length
                ? "Syncs on unlock, up to once every 24 hours per connection."
                : "Private Production trial on this Mac"
              : "All connected institutions and accounts."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {trialItems && <SyncAll items={trialItems} />}
          {!trial && (
            <Link className="btn" to="/import">
              Add or import
            </Link>
          )}
          {canLink && !trial && (
            <>
              <button className="btn" disabled={starting || connecting} onClick={() => connect(true)}>
                Link brokerage
              </button>
              <button
                type="button"
                disabled={starting || connecting}
                onClick={() => connect()}
                className="shrink-0 whitespace-nowrap rounded-lg bg-accent px-4 py-2.5 text-[13px] font-semibold text-bg hover:bg-accent-hover disabled:opacity-60"
              >
                {connecting ? "Connecting…" : starting ? "Preparing…" : "Link bank or card"}
              </button>
            </>
          )}
        </div>
      </div>

      {isLocal && session?.user.email === "Personal" && (
        <div className="mb-5 rounded-xl border border-border-subtle bg-surface p-4 text-[13px] leading-relaxed text-text-secondary">
          {trial ? (
            <div className="space-y-2.5">
              {unverified ? (
                <p className="text-alert">
                  A connection could not be verified. Disconnect it before adding another.
                </p>
              ) : trialItems && localLink ? (
                <>
                  <h2 className="font-semibold text-text-primary">
                    {trialItems.length ? "Link another institution" : "Connect your accounts"}
                  </h2>
                  <p>
                    Choose what to sync, then search Plaid for your US institution. The first logos are
                    suggestions. You can share multiple accounts in one connection.{" "}
                    {trialItems.length > 0 &&
                      "To add or remove an account at a linked institution, use Manage accounts in Plaid below."}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {trialLinkKinds.map((kind) => (
                      <button
                        type="button"
                        key={kind}
                        className={!trialItems.length && kind === "brokerage" ? "primary" : "btn"}
                        disabled={starting || connecting}
                        onClick={() => localLink.startTrial(kind)}
                      >
                        {trialLabels[kind]}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p>
                  {itemsLoading
                    ? "Checking connections…"
                    : "Couldn’t check existing connections. Unlock Fin again to retry."}
                </p>
              )}
              {!!trialItems?.length && (
                <Link className="text-link inline-block" to="/settings?tab=connected">
                  {unverified ? "Review and disconnect" : "Check sync, refresh or disconnect"} →
                </Link>
              )}
            </div>
          ) : canLink ? (
            <>
              Sync is available on request while Fin is connected. Use{" "}
              <Link className="text-link" to="/settings?tab=connected">
                Settings → Refresh
              </Link>{" "}
              to load the latest institution data.
            </>
          ) : (
            <details>
              <summary className="cursor-pointer font-medium text-text-primary">
                How do I connect my bank or brokerage?
              </summary>
              <p className="mt-3">Bank sync is off. Manual entries and CSV imports work without keys.</p>
              <p className="mt-2">
                For optional account sync, get a client ID and matching secret from{" "}
                <a
                  className="text-link"
                  href="https://dashboard.plaid.com/developers/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Plaid Dashboard
                </a>
                . To test real US accounts, use <code>pnpm local:trial</code> in a private Terminal. For
                Sandbox, run <code>pnpm local:plaid</code>. Then run <code>pnpm local:stop</code> and{" "}
                <code>pnpm local:connected</code>.
              </p>
              <p className="mt-2">
                Sandbox uses separate test records. Production connects real accounts and may incur charges.
                Start with <code>pnpm local:start</code> after stopping to disable bank sync.
              </p>
            </details>
          )}
        </div>
      )}
      {!!accounts?.length && !!items && (
        <HistoryCoveragePanel
          accounts={accounts}
          items={items}
          trial={trial}
          onImport={(id, balances) => setFile({ id, balances })}
        />
      )}
      {isLoading ? (
        <div className="flex flex-col gap-5">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-[160px] animate-pulse rounded-[14px] bg-surface" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <p className="text-[13px] text-text-muted">No connected accounts yet.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map(({ item, accounts: grpAccounts }) => {
            const statusLabel =
              item.source !== "plaid"
                ? item.source.toUpperCase()
                : item.status === "good"
                  ? "CONNECTED"
                  : item.status === "login_required"
                    ? "NEEDS ATTENTION"
                    : "ERROR";
            const isReauthing = preparingItemId === item.id || activeItemId === item.id;
            const isCollapsed = collapsedItemIds.has(item.id);
            const groupCurrency = grpAccounts[0]?.currency ?? "USD";
            const groupTotal = grpAccounts
              .filter((a) => !a.isHidden)
              .reduce(
                (sum, a) =>
                  sum + (a.type === "credit" || a.type === "loan" ? -1 : 1) * Number(a.currentBalance ?? 0),
                0,
              );

            return (
              <div
                key={item.id}
                className="overflow-hidden rounded-[14px] border border-border-subtle bg-surface"
              >
                <div className="flex items-center justify-between gap-3 border-b border-white/5 px-5 py-4">
                  <button
                    type="button"
                    onClick={() => toggleCollapsed(item.id)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 shrink-0 text-text-faint transition-transform",
                        isCollapsed && "-rotate-90",
                      )}
                    />
                    <span className="truncate text-[14px] font-semibold text-text-primary">
                      {item.institutionName ?? "Institution"}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded-md px-2 py-[3px] text-[10.5px] font-bold tracking-[0.03em]",
                        item.status === "good"
                          ? "bg-success/[0.12] text-success"
                          : "bg-alert/[0.14] text-alert",
                      )}
                    >
                      {statusLabel}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-3.5">
                    {grpAccounts.some((a) => !a.isHidden) &&
                      grpAccounts.every(
                        (a) => a.isHidden || (a.currency === groupCurrency && a.currentBalance !== null),
                      ) && (
                        <span className="tabular-nums text-[13px] font-semibold text-text-primary">
                          {formatMoney(groupTotal, groupCurrency)}
                        </span>
                      )}
                    {canLink && item.status === "login_required" && (
                      <button
                        type="button"
                        disabled={isReauthing}
                        onClick={() => reauth(item.id)}
                        className="shrink-0 text-[12px] font-semibold text-alert hover:text-[#FBBF24] disabled:opacity-60"
                      >
                        {isReauthing ? "Preparing…" : "Reconnect →"}
                      </button>
                    )}
                  </div>
                </div>

                <SyncProgress item={item} offline={!canLink} />
                {item.source === "plaid" && (item.accounts > 0 || (trial && canLink)) && (
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-border-subtle px-5 py-3">
                    {item.accounts > 0 && (
                      <div className="text-xs text-text-muted">
                        <LastUpdated value={item.lastSyncedAt} />
                      </div>
                    )}
                    {trial && canLink && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                        <TrialConnectionActions item={item} />
                      </div>
                    )}
                  </div>
                )}
                {!isCollapsed && (
                  <div className="flex flex-col">
                    {grpAccounts.length === 0 ? (
                      <p className="px-5 py-4 text-[12.5px] text-text-faint">No accounts synced yet.</p>
                    ) : (
                      grpAccounts.map((acc) => {
                        const dashHidden = hiddenIds.has(acc.id);
                        return (
                          <div
                            key={acc.id}
                            className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.03] px-5 py-3.5 last:border-b-0"
                            style={{ opacity: acc.isHidden ? 0.55 : 1 }}
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[13.5px] font-medium text-text-primary">
                                  {acc.name}
                                </span>
                                {acc.subtype && (
                                  <span className="rounded-[5px] bg-white/5 px-1.5 py-0.5 text-[10px] text-text-faint">
                                    {acc.subtype}
                                  </span>
                                )}
                                {acc.isHidden && (
                                  <span className="rounded-[5px] bg-danger/10 px-1.5 py-0.5 text-[10px] text-danger">
                                    Excluded from totals
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11.5px] text-text-faint">
                                •••• {acc.mask ?? "----"}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                              <div className="tabular-nums text-[14px] font-semibold text-text-primary">
                                {acc.currentBalance == null
                                  ? "—"
                                  : formatMoney(acc.currentBalance, acc.currency)}
                              </div>
                              <div className="flex flex-wrap items-center gap-3">
                                {acc.source === "import" && (
                                  <Link className="text-link" to={"/import?account=" + acc.id}>
                                    Update / Import
                                  </Link>
                                )}
                                {trial &&
                                  acc.source === "plaid" &&
                                  acc.currency === "USD" &&
                                  ["credit", "depository", "investment"].includes(acc.type) && (
                                    <button
                                      type="button"
                                      className="text-link text-[12px]"
                                      aria-label={"Add history for " + acc.name}
                                      onClick={() => setFile({ id: acc.id, balances: false })}
                                    >
                                      Add history
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  title="Rename this account"
                                  onClick={() => setRenaming(acc)}
                                  className="whitespace-nowrap text-[11px] font-medium text-text-faint hover:text-text-primary"
                                >
                                  Rename
                                </button>
                                {trial && localLink && item.source === "plaid" && item.accounts > 1 && (
                                  <button
                                    type="button"
                                    className="whitespace-nowrap text-[11px] font-medium text-text-muted hover:text-danger disabled:opacity-60"
                                    disabled={localLink.starting || localLink.connecting}
                                    aria-label={`Disconnect ${acc.name} in Plaid`}
                                    onClick={() =>
                                      void localLink.manageAccounts(item.id, {
                                        id: acc.id,
                                        label: acc.name + (acc.mask ? " · ••" + acc.mask : ""),
                                      })
                                    }
                                  >
                                    Disconnect in Plaid
                                  </button>
                                )}
                                <button
                                  type="button"
                                  title="Toggle dashboard card visibility"
                                  onClick={() => toggleDashboardHide(acc.id)}
                                  className={cn(
                                    "whitespace-nowrap text-[11px] font-medium",
                                    dashHidden ? "text-accent" : "text-text-faint",
                                  )}
                                >
                                  {dashHidden ? "Show on dashboard" : "Hide on dashboard"}
                                </button>
                                <button
                                  type="button"
                                  aria-label={"Exclude " + acc.name + " from totals"}
                                  role="switch"
                                  aria-checked={acc.isHidden}
                                  title="Toggle exclusion from totals"
                                  onClick={() =>
                                    toggleHiddenMutation.mutate({ id: acc.id, isHidden: !acc.isHidden })
                                  }
                                  className={cn(
                                    "relative h-[19px] w-[34px] shrink-0 rounded-full transition-colors",
                                    acc.isHidden ? "bg-danger/35" : "bg-white/10",
                                  )}
                                >
                                  <span
                                    className="absolute top-0.5 h-[15px] w-[15px] rounded-full bg-text-primary transition-[left]"
                                    style={{ left: acc.isHidden ? 17 : 2 }}
                                  />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {history && (
        <Modal
          open
          title="Add account history"
          description={[history.institutionName, history.name, history.mask && "••" + history.mask]
            .filter(Boolean)
            .join(" · ")}
          onOpenChange={(open) => !open && setFile(undefined)}
        >
          <FileForm key={history.id} account={history} linked balances={file?.balances} />
        </Modal>
      )}
      {renaming && (
        <RenameAccountDialog key={renaming.id} account={renaming} onClose={() => setRenaming(null)} />
      )}
    </div>
  );
}

function RenameAccountDialog({ account, onClose }: { account: AccountDto; onClose: () => void }) {
  const [name, setName] = useState(account.name);
  const [error, setError] = useState<string | undefined>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const renameMutation = useMutation({
    mutationFn: (values: { name: string }) => api.patch<AccountDto>(`/accounts/${account.id}`, values),
    onSuccess: () => {
      showToast("Renamed.");
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      onClose();
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const result = accountRenameFormSchema.safeParse({ name });
    if (!result.success) {
      setError(result.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    renameMutation.mutate(result.data);
  }

  return (
    <Modal open onOpenChange={(next) => !next && onClose()} title="Rename account">
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <FormField label="Name" error={error}>
          <input
            className="input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={account.name}
          />
        </FormField>

        <ModalActions>
          <ModalCancelButton>Cancel</ModalCancelButton>
          <button
            type="submit"
            disabled={renameMutation.isPending}
            className="rounded-lg bg-accent px-4 py-2.5 text-[13px] font-semibold text-bg hover:bg-accent-hover disabled:opacity-60"
          >
            {renameMutation.isPending ? "Saving…" : "Save"}
          </button>
        </ModalActions>
      </form>
    </Modal>
  );
}
