import { useCallback, useState, useSyncExternalStore } from "react";
import type { ContributionScenario } from "@fin/shared";
import { useQueryClient, type Query } from "@tanstack/react-query";
import { Navigate, Outlet, useLocation, Link } from "react-router";
import * as Dialog from "@radix-ui/react-dialog";
import { Menu, X, LockKeyhole, Sparkles } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Sidebar, Brand } from "@/components/layout/sidebar";
import { StatusBanner } from "@/components/layout/status-banner";
import { LocalLinkProvider } from "@/providers/local-link-provider";
import { isLocal } from "@/lib/local";

const failedActive = (query: Query) => query.isActive() && query.state.status === "error";
function LoadError() {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const subscribe = useCallback((listener: () => void) => cache.subscribe(listener), [cache]);
  // A failed widget must not leave an otherwise plausible, incomplete report.
  const failed = useSyncExternalStore(subscribe, () => cache.getAll().some(failedActive));
  if (!failed) return null;
  return (
    <div role="alert" className="bg-danger/10 px-6 py-3 text-danger">
      Some data couldn’t load. Totals may be incomplete.{" "}
      <button className="underline" onClick={() => void client.refetchQueries({ predicate: failedActive })}>
        Retry
      </button>
    </div>
  );
}

export function AppShell() {
  const { session, loading } = useAuth();
  if (loading) return <div className="p-8 text-text-muted">Opening Fin…</div>;
  if (!session) return <Navigate to="/sign-in" replace />;
  if (isLocal && session.user.localPlaid)
    return (
      <LocalLinkProvider
        key={session.user.id}
        mode={session.user.localPlaid}
        trial={!!session.user.localTrial}
      >
        <Workspace />
      </LocalLinkProvider>
    );
  return <Workspace key={session.user.id} />;
}
function Workspace() {
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);
  const [scenario, setScenario] = useState<ContributionScenario>({ contribution: "0", skipSymbols: [] });
  const { session, signOut } = useAuth();
  return (
    <div className="workspace flex h-dvh overflow-hidden">
      <div className="hidden lg:block">
        <Sidebar />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b bg-bg-sidebar px-4 py-2.5 lg:hidden">
          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Trigger aria-label="Open navigation" className="p-2">
              <Menu size={20} />
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60" />
              <Dialog.Content
                aria-describedby={undefined}
                className="fixed inset-y-0 left-0 z-50 outline-none"
              >
                <Dialog.Title className="sr-only">Navigation</Dialog.Title>
                <Sidebar onNavigate={() => setOpen(false)} />
                <Dialog.Close
                  className="absolute top-5 -right-10 rounded-full bg-surface p-2"
                  aria-label="Close navigation"
                >
                  <X size={16} />
                </Dialog.Close>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <Brand />
          <div className="flex items-center">
            <Link to="/ask" className="p-2 text-accent" aria-label="Ask Fin">
              <Sparkles size={17} />
            </Link>
            <button aria-label={isLocal ? "Lock workspace" : "Sign out"} onClick={signOut} className="p-2">
              <LockKeyhole size={17} />
            </button>
          </div>
        </div>
        {session?.user.localPlaid === "sandbox" && (
          <div className="border-b border-alert/30 bg-alert/10 px-5 py-2 text-xs text-alert">
            Plaid Sandbox · Test records only. Your personal finances are separate.
          </div>
        )}
        {session?.user.localTrial && (
          <div className="border-b border-alert/30 bg-alert/10 px-5 py-2 text-xs text-alert">
            Plaid Production · Encrypted on this Mac · Cloud AI off · Locks on reload, after 10 minutes idle
            or 30 minutes total · Fin stops after 5 minutes locked
          </div>
        )}
        <StatusBanner />
        <LoadError />
        <main
          key={pathname === "/transactions" ? pathname + search : pathname}
          className="min-w-0 flex-1 overflow-y-auto"
        >
          <div className="mx-auto max-w-[1510px] px-4 py-5 sm:px-7 sm:py-7 xl:px-10">
            <Outlet context={{ scenario, setScenario }} />
          </div>
        </main>
      </div>
    </div>
  );
}
