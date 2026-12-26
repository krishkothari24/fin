import { ChevronDown, ChevronUp } from "lucide-react";
import { chartRanges } from "@/ios/chart-ranges";
import { IPhonePairing } from "@/components/iphone-pairing";
import { AiSettings } from "@/components/ai-settings";
import { MemoryTab } from "@/components/advisor-memory";
import { LastUpdated, SyncProgress } from "@/components/sync-progress";
import { SyncAll } from "@/components/sync-all";
import { useTrialSyncPending } from "@/hooks/use-trial-sync";
import { TrialConnectionActions } from "@/components/trial-connection-actions";
import { AlertsTab } from "@/components/alerts-tab";
import { useSearchParams } from "react-router";
import { PhoneCopy } from "@/components/phone-copy";
import { lazy, Suspense, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DashboardConfig, WidgetId, LocalBackupStatus } from "@fin/shared";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { useAccounts, useDashboardConfig, useItems } from "@/lib/queries";
import { isLocal, localLockChannel } from "@/lib/local";
import { api, UNAUTHORIZED_EVENT } from "@/lib/api";
import { useReauth } from "@/hooks/use-reauth";
import { cn } from "@/lib/utils";

const DeviceSettings = lazy(()=>import("@/ios/settings").then(m=>({default:m.DeviceSettings})));
const phone=import.meta.env.MODE==="ios";
const WIDGET_LABELS: Record<WidgetId, string> = {
  net_worth: "Net Worth",
  accounts: "Accounts",
  spending_by_category: "Spending by Category",
  recent_transactions: "Recent Transactions",
  cash_flow: "Cash Flow",
  holdings: "Holdings",
  liabilities: "Liabilities",
  recurring: "Recurring",
  manual_assets: "Assets & Liabilities",
  budgets: "Budgets",
  goals: "Goals",
};

type SettingsTab = "dashboard" | "assistant" | "alerts" | "connected" | "profile";

function Switch({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={on}
      onClick={onClick}
      className={cn(
        "relative h-[19px] w-[34px] shrink-0 rounded-full transition-colors",
        on ? "bg-accent" : "bg-[#89999f]",
      )}
    >
      <span
        className="absolute top-0.5 h-[15px] w-[15px] rounded-full bg-white shadow-sm transition-[left]"
        style={{ left: on ? 17 : 2 }}
      />
    </button>
  );
}

export function SettingsRoute() {
  const { session } = useAuth();
  const [params, change] = useSearchParams();
  const tab = ["connected", "profile", "alerts", "assistant"].includes(params.get("tab") ?? "")
    ? params.get("tab")
    : "dashboard";
  const setTab = (tab: SettingsTab) => change({ tab });
  if (phone) {
    const titles = {
      dashboard:"Customize home", connected:"Bank connections", profile:"Profile",
      restore:"Backup & restore", alerts:"Alerts", assistant:"AI & memory",
    };
    const key = params.get("tab");
    const section = key && Object.hasOwn(titles,key) ? key as keyof typeof titles : null;
    return <div className="phone-settings">
      <h1>{section ? titles[section] : "Settings"}</h1>
      {section==="dashboard" ? <DashboardTab/> : section==="alerts" ? <AlertsTab/> :
        <Suspense fallback={<div className="phone-loading">Opening…</div>}>
          <DeviceSettings tab={section??"index"}/>
          {section==="assistant" && <MemoryTab/>}
        </Suspense>}
    </div>;
  }

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:gap-7">
      <div className="min-w-0 shrink-0 sm:w-[190px]">
        <h1 className="mb-3">Settings</h1>
        <nav aria-label="Settings" className="flex flex-wrap gap-1 sm:flex-col">
          {(
            [
              ["dashboard", "Dashboard"],
              ["alerts", "Alerts"],
              ["assistant", "AI & memory"],
              ["connected", "Connected Accounts"],
              ["profile", "Profile"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-current={tab === key ? "page" : undefined}
              onClick={() => setTab(key)}
              className={cn(
                "rounded-lg px-2.5 py-2 text-left text-[13px] font-medium sm:px-3 sm:py-2.5",
                tab === key ? "bg-accent/[0.12] text-accent" : "text-text-secondary hover:bg-surface-hover",
              )}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      <div className="min-w-0 max-w-[640px] flex-1">
        {tab === "dashboard" && <DashboardTab />}
        {tab === "alerts" && <AlertsTab />}
        {tab === "assistant" && (
          <div className="space-y-5">
            {session?.user.localTrial ? (
              <div className="panel space-y-2 p-4">
                <h3 className="font-semibold">Private answers on this Mac</h3>
                <p>
                  Ask Fin uses the installed Qwen 3.5 9B model to interpret questions and explain
                  calculations. It can use the last three exchanges in this chat for follow-ups. Cloud AI is
                  off.
                </p>
                <p>
                  Check the calculations and source records before relying on an explanation. Replies labeled
                  Built-in use Fin’s calculations alone.
                </p>
              </div>
            ) : (
              <AiSettings />
            )}
            <MemoryTab />
          </div>
        )}
        {(tab==="connected"||tab==="profile") && (
          <div className="grid gap-4">
            {tab==="connected"?<ConnectedAccountsTab/>:<ProfileTab/>}
            {isLocal && session?.user.email==="Personal" && session.user.localPlaid!=="sandbox" && <PhoneCopy/>}
          </div>)}
      </div>
    </div>
  );
}

function useConfigMutation() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  return useMutation({
    scope: { id: "dashboard-preferences" },
    mutationFn: (nextConfig: DashboardConfig) => api.put<DashboardConfig>("/dashboard/config", nextConfig),
    onMutate: async (nextConfig) => {
      await queryClient.cancelQueries({ queryKey: ["dashboard-config"] });
      const previous = queryClient.getQueryData<DashboardConfig>(["dashboard-config"]);
      queryClient.setQueryData(["dashboard-config"], nextConfig);
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(["dashboard-config"], ctx.previous);
      showToast("Couldn’t save dashboard preferences. Try again.");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["dashboard-config"] }),
  });
}

function DashboardTab() {
  const { data: config } = useDashboardConfig();
  const mutation = useConfigMutation();
  const queryClient = useQueryClient();

  if (!config) {
    return <div className="h-40 animate-pulse rounded-[14px] bg-surface" />;
  }

  const sorted = config.widgets.slice().sort((a, b) => a.order - b.order);
  const rangeLabel = phone ? "Net worth chart" : "Default date range";
  const rangeOptions = phone
    ? chartRanges(config.defaultRangeDays)
    : [7, 14, 30, 60, 90].map((days) => ({ days, label: days + " days" }));

  // Read the latest optimistic value from the cache rather than the closed-over `config` —
  // otherwise rapid consecutive toggles/reorders (each still holding the pre-click config)
  // race and silently clobber each other's changes.
  function latestConfig(): DashboardConfig {
    return queryClient.getQueryData<DashboardConfig>(["dashboard-config"]) ?? config!;
  }

  function moveWidget(id: WidgetId, direction: -1 | 1) {
    const current = latestConfig();
    const sortedNow = current.widgets.slice().sort((a, b) => a.order - b.order);
    const idx = sortedNow.findIndex((w) => w.id === id);
    const swapIdx = idx + direction;
    if (swapIdx < 0 || swapIdx >= sortedNow.length) return;
    const a = sortedNow[idx];
    const b = sortedNow[swapIdx];
    const widgets = current.widgets.map((w) => {
      if (w.id === a.id) return { ...w, order: b.order };
      if (w.id === b.id) return { ...w, order: a.order };
      return w;
    });
    mutation.mutate({ ...current, widgets });
  }

  function toggleWidget(id: WidgetId) {
    const current = latestConfig();
    const widgets = current.widgets.map((w) => (w.id === id ? { ...w, enabled: !w.enabled } : w));
    mutation.mutate({ ...current, widgets });
  }

  return (
    <div className="flex flex-col gap-[18px]">
      <div className="rounded-[14px] border border-border-subtle bg-surface px-5 py-[18px]">
        <h2 className="mb-3">Widgets</h2>
        {phone&&<p className="muted mb-2">Use the arrows to change the order. Switch off any sections you don’t need.</p>}
        <div className="flex flex-col gap-2">
          {sorted.map((w, idx) => (
            <div key={w.id} className="flex items-center justify-between gap-2 border-b py-1.5 last:border-0">
              <div className="text-[13px] font-medium text-text-primary">{WIDGET_LABELS[w.id]}</div>
              <div className="flex shrink-0 items-center gap-3">
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    aria-label={"Move " + WIDGET_LABELS[w.id] + " up"}
                    onClick={() => moveWidget(w.id, -1)}
                    className="icon-btn size-8 min-h-8 text-[11px] disabled:opacity-30"
                  >
                    {phone?<ChevronUp size={17}/>:"▲"}
                  </button>
                  <button
                    type="button"
                    disabled={idx === sorted.length - 1}
                    aria-label={"Move " + WIDGET_LABELS[w.id] + " down"}
                    onClick={() => moveWidget(w.id, 1)}
                    className="icon-btn size-8 min-h-8 text-[11px] disabled:opacity-30"
                  >
                    {phone?<ChevronDown size={17}/>:"▼"}
                  </button>
                </div>
                <Switch
                  label={"Show " + WIDGET_LABELS[w.id]}
                  on={w.enabled}
                  onClick={() => toggleWidget(w.id)}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-[14px] border border-border-subtle bg-surface px-5 py-[18px]">
        <h2 className="mb-4">Preferences</h2>
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-text-primary">{rangeLabel}</div>
            </div>
            <select
              aria-label={rangeLabel}
              value={config.defaultRangeDays}
              onChange={(e) => mutation.mutate({ ...config, defaultRangeDays: Number(e.target.value) })}
              className="rounded-lg border border-border-subtle bg-bg px-3 py-2 text-[13px] text-text-primary outline-none"
            >
              {rangeOptions.map(({ days, label }) => (
                <option key={days} value={days}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-text-primary">Currency</div>
            </div>
            <span className="text-[13px] text-text-secondary">USD</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ConnectedAccountsTab() {
  const { session } = useAuth();
  const syncingAll = useTrialSyncPending();
  const canLink = (!isLocal && import.meta.env.VITE_BANK_SYNC !== "off") || !!session?.user.localPlaid;
  const { data: items, isLoading } = useItems();
  const { data: accounts, isLoading: loadingAccounts } = useAccounts();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { reauth, preparingItemId, activeItemId } = useReauth();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const refreshMutation = useMutation({
    onError: (error) => {
      showToast(error.message);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    },
    mutationFn: (id: string) => api.post<{ refreshed: number }>(`/items/${id}/refresh`),
    onSuccess: () => {
      showToast("Refresh queued. Check again after sync completes.");
      void queryClient.invalidateQueries();
    },
  });

  const disconnectMutation = useMutation({
    onError: (error) => showToast(error.message),
    mutationFn: (id: string) => api.delete<{ removed: boolean }>(`/items/${id}`),
    onSuccess: (_, id) => {
      showToast(
        items?.find((i) => i.id === id)?.source === "plaid" ? "Account disconnected." : "Account removed.",
      );
      setConfirmingId(null);
      if (session?.user.localTrial) queryClient.removeQueries({ type: "inactive" });
      queryClient.invalidateQueries();
    },
  });

  if (isLoading || loadingAccounts) {
    return (
      <div className="flex flex-col gap-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-[62px] animate-pulse rounded-xl bg-surface" />
        ))}
      </div>
    );
  }

  if (!items || !accounts) return null;
  if (items.length === 0) {
    return <p className="text-[13px] text-text-muted">No connected accounts yet.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {isLocal && session?.user.localPlaid === "production" && items.some((item) => item.source === "plaid") && <IPhonePairing />}
      {session?.user.localTrial && items.some((i) => i.source === "plaid" && i.accounts) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-xs leading-5 text-text-muted">
            Fin checks Plaid on unlock and about every six hours while unlocked. Purchases appear after Plaid
            receives them from your bank.
          </p>
          <SyncAll items={items} disabled={refreshMutation.isPending} />
        </div>
      )}
      {items.map((item) => {
        const names = accounts
          .filter((a) => a.itemId === item.id)
          .map((a) => a.name + (a.mask ? " ••" + a.mask : ""))
          .join(", ");
        const connected = item.source === "plaid";
        const action = connected ? "Disconnect" : "Remove";
        const statusLabel =
          item.source !== "plaid"
            ? item.source.toUpperCase()
            : item.status === "good"
              ? "CONNECTED"
              : item.status === "login_required"
                ? "NEEDS ATTENTION"
                : "ERROR";
        const isReauthing = preparingItemId === item.id || activeItemId === item.id;
        const isRefreshing = refreshMutation.isPending && refreshMutation.variables === item.id;
        const isDisconnecting = disconnectMutation.isPending && disconnectMutation.variables === item.id;

        return (
          <div
            key={item.id}
            className="rounded-xl border border-border-subtle bg-surface px-[18px] py-3.5 [overflow-wrap:anywhere]"
          >
            <div className="flex flex-wrap items-center justify-between gap-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="text-[13.5px] font-semibold text-text-primary">
                  {item.institutionName ?? "Institution"}
                </div>
                <div
                  className={cn(
                    "whitespace-nowrap rounded-md px-2 py-[3px] text-[10.5px] font-bold tracking-[0.03em]",
                    item.status === "good" ? "bg-success/[0.12] text-success" : "bg-alert/[0.14] text-alert",
                  )}
                >
                  {statusLabel}
                </div>
                <div className="whitespace-nowrap text-[11.5px] text-text-faint">
                  {item.accounts === 1 ? "1 account" : `${item.accounts} accounts`}
                </div>
              </div>
              {connected && !canLink ? (
                <span className="text-xs text-text-muted">
                  Offline · Start with pnpm local:connected to manage
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-3.5">
                  {item.status === "login_required" && (
                    <button
                      type="button"
                      disabled={isReauthing}
                      onClick={() => reauth(item.id)}
                      className="whitespace-nowrap text-[12px] font-semibold text-alert disabled:opacity-60"
                    >
                      {isReauthing ? "Preparing…" : "Reconnect"}
                    </button>
                  )}
                  {item.source === "plaid" && (!session?.user.localTrial || item.accounts > 0) && (
                    <button
                      type="button"
                      disabled={
                        isRefreshing ||
                        syncingAll ||
                        (!!session?.user.localTrial &&
                          item.progress.some((p) => p.state === "syncing" || p.state === "waiting"))
                      }
                      onClick={() => refreshMutation.mutate(item.id)}
                      className="whitespace-nowrap text-[12px] font-semibold text-accent disabled:opacity-60"
                    >
                      {isRefreshing ? "Refreshing…" : "Refresh"}
                    </button>
                  )}
                  {session?.user.localTrial && connected ? (
                    <TrialConnectionActions item={item} disabled={isRefreshing} />
                  ) : (
                    <button
                      type="button"
                      disabled={disconnectMutation.isPending}
                      onClick={() => setConfirmingId(item.id)}
                      className="whitespace-nowrap text-[12px] font-semibold text-text-muted"
                    >
                      {action}
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="mt-1.5 text-[13px] text-text-secondary">{names || "No active accounts"}</div>
            {session?.user.localTrial && connected && item.accounts === 0 && (
              <p role="alert" className="mt-2 text-sm text-alert">
                Fin couldn't verify the connection. No accounts were imported. Choose Disconnect to retry
                revocation.
              </p>
            )}
            <SyncProgress item={item} offline={!canLink} details />
            {connected && item.accounts > 0 && (
              <div className="mt-1.5 text-xs text-text-muted">
                <LastUpdated value={item.lastSyncedAt} />
              </div>
            )}

            {confirmingId === item.id && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[9px] border border-danger/20 bg-danger/[0.08] px-3.5 py-2.5">
                <div className="text-[12.5px] text-danger">
                  {action} {names || item.institutionName || "this connection"}? This permanently deletes the
                  associated transactions, holdings and balance history.
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingId(null)}
                    className="rounded-[7px] bg-track px-3 py-1.5 text-[12px] font-semibold text-text-secondary-strong"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isDisconnecting}
                    onClick={() => disconnectMutation.mutate(item.id)}
                    className="rounded-[7px] bg-danger px-3 py-1.5 text-[12px] font-semibold text-bg disabled:opacity-60"
                  >
                    {isDisconnecting ? (connected ? "Disconnecting…" : "Removing…") : action}
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ProfileTab() {
  const { session, signOut } = useAuth();
  const email = session?.user.email ?? "";

  return (
    <div className="rounded-[14px] border border-border-subtle bg-surface px-6 py-[22px]">
      <div className="mb-5 flex items-center gap-3.5">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-accent/10 text-[15px] font-bold text-text-secondary">
          {email ? email.slice(0, 2).toUpperCase() : "?"}
        </span>
        <div>
          <div className="text-[15px] font-semibold text-text-primary">{email || "Signed in"}</div>
          <div className="text-[12.5px] text-text-muted">Signed in</div>
        </div>
      </div>
      <button
        type="button"
        onClick={() => signOut()}
        className="inline-block rounded-lg bg-danger/10 px-4 py-2.5 text-[13px] font-semibold text-danger"
      >
        {isLocal ? "Lock workspace" : "Sign out"}
      </button>
      {isLocal && email === "Personal" && !session?.user.localTrial && (
        <>
          {session?.user.localPlaid !== "sandbox" && <BackupPanel />}
          <PasswordForm />
        </>
      )}
    </div>
  );
}

function BackupPanel() {
  const qc = useQueryClient();
  const key = ["local", "backup"] as const;
  const status = useQuery({
    queryKey: key,
    queryFn: () => api.get<LocalBackupStatus>("/local/backup"),
    refetchOnMount: "always",
    refetchInterval: (q) => (q.state.data?.running ? 2000 : false),
    retry: false,
  });
  const save = useMutation({
    mutationFn: () => api.post<LocalBackupStatus>("/local/backup"),
    onSuccess: (result) => {
      qc.setQueryData(key, result);
    },
    onError: () => {
      void status.refetch();
    },
  });
  const last = status.data?.last;
  const busy = status.data?.running || save.isPending;
  return (
    <section className="mt-6 grid gap-3 border-t pt-5">
      <h2>Encrypted backup</h2>
      <p className="text-[13px] leading-relaxed text-text-secondary-strong">
        Save the local database, including sample and Sandbox records, to this computer. Fin checks each
        backup by restoring it in a temporary database.
      </p>
      <div className="rounded-lg border bg-bg/40 p-3" role="status">
        {busy ? (
          "Saving and verifying your backup…"
        ) : status.isPending ? (
          "Checking backup status…"
        ) : status.isError ? (
          "Backup status unavailable."
        ) : last ? (
          <>
            <div className="text-accent">Last verified {new Date(last.verifiedAt).toLocaleString()}</div>
            <div className="mt-1 break-all text-xs text-text-secondary">
              {last.filename} · {Math.ceil(last.bytes / 1024).toLocaleString()} KB
            </div>
          </>
        ) : (
          "No verified backup on record."
        )}
      </div>
      <p className="muted leading-relaxed">
        Copy the archive from <code>.fin-local/backups</code> to protected storage. Keep a separate copy of{" "}
        <code>.fin-local/backup-key</code> and the password used when you made the backup. You need them for
        recovery.
      </p>
      <div>
        <button
          type="button"
          className="btn"
          disabled={busy || status.isPending}
          onClick={() => save.mutate()}
        >
          {busy ? "Verifying…" : "Create encrypted backup"}
        </button>
      </div>
      {save.isError && (
        <p role="alert" className="text-sm text-danger">
          {save.error.message}
        </p>
      )}
    </section>
  );
}

function PasswordForm() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { showToast } = useToast();
  return (
    <form
      className="mt-6 grid gap-4 border-t pt-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const current = form.get("current");
        const next = form.get("next");
        if (next !== form.get("repeat")) {
          setError("New passwords don’t match.");
          return;
        }
        setError("");
        setSaving(true);
        try {
          // Credentials never enter the mutation cache.
          await api.put("/local/password", { current, next });
          showToast("Password changed. Unlock Fin with your new password.");
          window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
          if (typeof BroadcastChannel !== "undefined") {
            const channel = new BroadcastChannel(localLockChannel);
            channel.postMessage("lock");
            channel.close();
          }
        } catch (error) {
          setError((error as Error).message);
          setSaving(false);
        }
      }}
    >
      <div>
        <h2>Change local password</h2>
        <p className="muted mt-1">
          This locks your personal workspace in every tab. Older backups still use the password from the time
          they were created.
        </p>
      </div>
      <label>
        Current password
        <input
          className="input mt-2 w-full"
          type="password"
          name="current"
          autoComplete="current-password"
          required
          minLength={12}
          maxLength={256}
        />
      </label>
      <label>
        New password
        <input
          className="input mt-2 w-full"
          type="password"
          name="next"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={256}
          placeholder="At least 12 characters"
        />
      </label>
      <label>
        Confirm new password
        <input
          className="input mt-2 w-full"
          type="password"
          name="repeat"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={256}
        />
      </label>
      {error && (
        <p className="text-danger" role="alert">
          {error}
        </p>
      )}
      <button disabled={saving} className="primary justify-self-start">
        {saving ? "Updating…" : "Change password and lock"}
      </button>
    </form>
  );
}
