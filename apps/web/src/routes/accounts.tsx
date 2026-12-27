import { TabHeading } from "@/ios/tab-heading";
import { AccountSummary, ConnectBankRow } from "@/ios/account-summary";
import { PhoneAccountGroup } from "@/ios/account-list";
import { accountIdentity, accountLabel } from "@/lib/account-label";
import { DeviceContext } from "@/ios/context";
import { LastUpdated, SyncProgress } from "@/components/sync-progress";
import { SyncAll } from "@/components/sync-all";
import { HistoryCoveragePanel } from "@/components/history-coverage";
import { FileForm } from "./import";
import { TrialConnectionActions } from "@/components/trial-connection-actions";
import { isLocal } from "@/lib/local";
import { Link, useSearchParams } from "react-router";
import { useContext, useState } from "react";
import { LocalLinkContext } from "@/hooks/local-link-context";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Ellipsis, Plus } from "lucide-react";
import { AccountIcon } from "@/components/account-icon";
import { NetWorthWidget } from "@/components/dashboard/net-worth-widget";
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
  const device = useContext(DeviceContext);
  const canLink = !device && ((!isLocal && import.meta.env.VITE_BANK_SYNC !== "off") || !!session?.user.localPlaid);
  const { data: items, isLoading: itemsLoading } = useItems();
  const { data: accounts, isLoading: accountsLoading } = useAccounts();
  const phone = import.meta.env.MODE === "ios";
  const [params] = useSearchParams();
  const historyFirst = !phone || params.get("history") === "1";
  const trial = !!session?.user.localTrial;
  const localLink = useContext(LocalLinkContext);
  const trialItems = trial ? items?.filter((item) => item.source === "plaid") : undefined;
  const unverified = trialItems?.some((item) => !item.accounts);
  const { data: config } = useDashboardConfig();
  const queryClient = useQueryClient();
  const { connect, starting, connecting } = usePlaidConnect();
  const { reauth, preparingItemId, activeItemId } = useReauth();
  const [collapsedItemIds, setCollapsedItemIds] = useState<Set<string>>(new Set());
  const [managedId, setManagedId] = useState<string>();
  const [renaming, setRenaming] = useState<AccountDto | null>(null);
  const [file, setFile] = useState<{ id: string; balances: boolean }>();
  const history = (phone || trial) && accounts?.find((a) => a.id === file?.id && a.source === "plaid");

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

  if (phone) {
    groups.sort((a, b) =>
      (a.item.institutionName ?? "").localeCompare(b.item.institutionName ?? "") ||
      a.item.id.localeCompare(b.item.id),
    );
  }

  const isLoading = itemsLoading || accountsLoading;
  const coverage = !!accounts?.length && (
    <HistoryCoveragePanel
      accounts={accounts}
      trial={trial || phone}
      onImport={(id, balances) => setFile({ id, balances })}
    />
  );

  return (
    <div className="animate-[fadeIn_0.25s_ease]">
      {phone && !params.size ? (
        <TabHeading title="Accounts">
          <Link to="/import" className="tab-add" aria-label="Add or import"><Plus aria-hidden /> Add</Link>
        </TabHeading>
      ) : (
      <div className="heading">
        <h1>Accounts</h1>
        <div className="flex flex-wrap gap-2">
          {trialItems && <SyncAll items={trialItems} />}
          {!trial && (
            <Link className={canLink ? "btn" : "primary"} to="/import">
              <Plus size={16} /> Add or import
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
                className="primary"
              >
                {connecting ? "Connecting…" : starting ? "Preparing…" : "Link bank or card"}
              </button>
            </>
          )}
        </div>
      </div>
      )}

      {phone && !!accounts?.length && <AccountSummary/>}
      {(device?.personal || (isLocal && session?.user.email === "Personal")) && (
        <div className={phone ? undefined : trial ? "panel mb-4 p-4" : "mb-4 text-[13px]"}>
          {phone ? <ConnectBankRow/> : trial ? (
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
                  {unverified ? "Review and disconnect" : "Connection settings"} →
                </Link>
              )}
            </div>
          ) : canLink ? (
            <Link className="text-link" to="/settings?tab=connected">
              Connection settings →
            </Link>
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
      {historyFirst && coverage}
      {isLoading ? (
        <div className="flex flex-col gap-5">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-[160px] animate-pulse rounded-[14px] bg-surface" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <p className="text-[13px] text-text-muted">No connected accounts yet.</p>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(360px,1fr)]">
          {!phone && !!accounts?.length && (
            <div className="min-w-0 xl:sticky xl:top-6 xl:col-start-2 xl:row-start-1">
              <NetWorthWidget />
            </div>
          )}
          <div className={phone ? "account-groups" : "grid min-w-0 gap-4 xl:col-start-1 xl:row-start-1"}>
            {groups.map(({ item, accounts: grpAccounts }) => {
              const isReauthing = preparingItemId === item.id || activeItemId === item.id;
              const isCollapsed = collapsedItemIds.has(item.id);
              const included = grpAccounts.filter((a) => !a.isHidden);
              const currency = included[0]?.currency;
              const canSum =
                currency && included.every((a) => a.currency === currency && a.currentBalance !== null);
              const total = canSum
                ? formatMoney(
                    included.reduce(
                      (sum, a) =>
                        sum + (a.type === "credit" || a.type === "loan" ? -1 : 1) * Number(a.currentBalance),
                      0,
                    ),
                    currency,
                  )
                : undefined;

              if (phone)
                return (
                  <PhoneAccountGroup
                    key={item.id}
                    item={item}
                    accounts={grpAccounts}
                    collapsed={isCollapsed}
                    onToggle={() => toggleCollapsed(item.id)}
                    total={isCollapsed || included.length > 1 ? total : undefined}
                    actions={{
                      hiddenIds,
                      rename: setRenaming,
                      addHistory: (id) => setFile({ id, balances: false }),
                      toggleHome: toggleDashboardHide,
                      toggleTotals: (a) => toggleHiddenMutation.mutate({ id: a.id, isHidden: !a.isHidden }),
                    }}
                  />
                );

              return (
                <div key={item.id} className="panel overflow-hidden account-institution">
                  <div className="flex items-center justify-between gap-3 bg-bg/60 px-4 py-3">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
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
                      {item.status !== "good" && <span className="text-xs text-alert">Needs attention</span>}
                    </button>
                    <div className="flex shrink-0 items-center gap-3.5">
                      {total && (
                        <span className="tabular-nums text-[13px] font-semibold text-text-primary">
                          {total}
                        </span>
                      )}
                      {canLink && item.status === "login_required" && (
                        <button
                          type="button"
                          disabled={isReauthing}
                          onClick={() => reauth(item.id)}
                          className="shrink-0 text-[12px] font-semibold text-alert hover:text-accent disabled:opacity-60"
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
                          const identity = accountIdentity(acc.name, acc.mask);
                          const dashHidden = hiddenIds.has(acc.id);
                          const managed = managedId === acc.id;
                          const manageId = "manage-account-" + acc.id;
                          return (
                            <div key={acc.id} className="border-b px-4 py-3 last:border-b-0 sm:px-5">
                              <div className="row gap-2">
                                <Link
                                  className="flex min-w-0 flex-1 items-center gap-2.5 hover:text-accent"
                                  to={
                                    (acc.type === "investment"
                                      ? "/investments?account="
                                      : "/transactions?account=") + acc.id
                                  }
                                >
                                  <AccountIcon account={acc} />
                                  <span className="min-w-0">
                                    <span className="block truncate font-medium">{identity.name}</span>
                                    {identity.mask && (
                                      <span className="block text-xs text-text-secondary">•• {identity.mask}</span>
                                    )}
                                    {acc.isHidden && (
                                      <span className="text-xs text-alert">Excluded from totals</span>
                                    )}
                                  </span>
                                <span className="ml-auto font-semibold">
                                  {acc.currentBalance == null
                                    ? "—"
                                    : formatMoney(
                                        (["credit", "loan"].includes(acc.type) ? -1 : 1) *
                                          Number(acc.currentBalance),
                                        acc.currency,
                                      )}
                                </span>
                                </Link>
                                <button
                                  type="button"
                                  className="icon-btn size-8 min-h-8"
                                  aria-label={"Manage " + acc.name}
                                  title={"Manage " + acc.name}
                                  aria-controls={manageId}
                                  aria-expanded={managed}
                                  onClick={() => setManagedId(managed ? undefined : acc.id)}
                                >
                                  <Ellipsis size={18} />
                                </button>
                              </div>
                              {trial &&
                                acc.source === "plaid" &&
                                acc.currency === "USD" &&
                                ["credit", "depository", "investment"].includes(acc.type) && (
                                  <button
                                    type="button"
                                    className="text-link mb-1 mt-2 text-[12px]"
                                    aria-label={"Add history for " + acc.name}
                                    onClick={() => setFile({ id: acc.id, balances: false })}
                                  >
                                    Add history
                                  </button>
                                )}
                              <div
                                id={manageId}
                                hidden={!managed}
                                className={cn(
                                  "mt-3 flex-wrap items-center gap-3 border-t pt-3",
                                  managed && "flex",
                                )}
                              >
                                {acc.source === "import" && (
                                  <Link className="text-link" to={"/import?account=" + acc.id}>
                                    Update or import
                                  </Link>
                                )}
                                <button
                                  className="btn !py-1.5"
                                  type="button"
                                  onClick={() => setRenaming(acc)}
                                >
                                  Rename
                                </button>
                                {trial && localLink && item.source === "plaid" && item.accounts > 1 && (
                                  <button
                                    type="button"
                                    className="btn !py-1.5 hover:text-danger"
                                    disabled={localLink.starting || localLink.connecting}
                                    aria-label={`Disconnect ${acc.name} in Plaid`}
                                    onClick={() =>
                                      void localLink.manageAccounts(item.id, {
                                        id: acc.id,
                                        label: accountLabel(acc.name, acc.mask),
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
                                  className="btn !py-1.5"
                                >
                                  {dashHidden ? "Show on dashboard" : "Hide on dashboard"}
                                </button>
                                <div className="flex items-center gap-2 text-text-muted">
                                  <span>Exclude from totals</span>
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
                                      acc.isHidden ? "bg-danger" : "bg-text-muted",
                                    )}
                                  >
                                    <span
                                      className="absolute top-0.5 h-[15px] w-[15px] rounded-full bg-white transition-[left]"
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
        </div>
      )}

      {!historyFirst && coverage && <div className="mt-4">{coverage}</div>}
      {history && (
        <Modal
          open
          title="Add account history"
          description={[history.institutionName, accountLabel(history.name, history.mask)]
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
