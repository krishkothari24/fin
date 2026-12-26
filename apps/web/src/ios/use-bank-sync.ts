import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AiRoute } from "@fin/shared";
import { workspaceError, type BankSyncOutcome } from "./ledger";
import type { DeviceBridge, Workspace } from "./contract";

type Status = {
  realm: "sandbox";
  connections: { id: string; demo: boolean; removing: boolean }[];
};

export function useBankSync(workspace: Workspace, bridge: DeviceBridge | null) {
  const client = useQueryClient();
  const [account, setAccount] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcomes, setOutcomes] = useState<BankSyncOutcome[] | null>(null);
  const running = useRef(false);
  const mounted = useRef(false);

  const service = useCallback(
    async (action: string, input: unknown = {}) => {
      if (!bridge) throw Error("Unlock your workspace first.");
      const { payload } = await bridge.service({
        action,
        payload: JSON.stringify(input),
      });
      return JSON.parse(payload);
    },
    [bridge],
  );

  const refresh = useCallback(async () => {
    const next: Status = await service("status");
    if (next.realm !== "sandbox") throw Error("Unexpected bank environment.");
    setAccount(next);
    return next;
  }, [service]);

  const run = useCallback(
    async (action: "sync" | "link" | "demo" | "disconnect", id?: string) => {
      if (!bridge || running.current) return;
      running.current = true;
      setBusy(true);
      setError("");
      try {
        if (action !== "sync") {
          await service(action, id ? { id } : {});
          setOutcomes(null);
        }
        const status = await refresh();
        if (
          action === "disconnect" ||
          !status.connections.some((c) => !c.removing)
        )
          return;
        for (const wait of [0, 1500, 3000, 6000]) {
          if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
          if (!mounted.current) return;
          const results = await workspace.sync();
          if (!mounted.current) return;
          setOutcomes(results);
          await client.invalidateQueries();
          if (
            !results.some(
              (r) => r.state === "preparing" || r.state === "history",
            )
          )
            break;
        }
      } catch (e) {
        if ((e as { code?: string })?.code !== "CANCELLED")
          setError(workspaceError(e));
        if (action !== "sync" && mounted.current)
          await refresh().catch(() => {});
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [bridge, client, workspace, refresh, service],
  );

  useEffect(() => {
    mounted.current = true;
    const initialSync = bridge
      ? window.setTimeout(() => void run("sync"), 0)
      : undefined;
    return () => {
      window.clearTimeout(initialSync);
      mounted.current = false;
    };
  }, [run, bridge]);

  return {
    account,
    busy,
    error,
    outcomes,
    route: undefined as AiRoute | undefined,
    sync: () => run("sync"),
    connect: (mode: "demo" | "link") => run(mode),
    disconnect: (id: string) => run("disconnect", id),
    isLinked: (name: string | null | undefined) =>
      !account ||
      account.connections.some(
        (c) => name === "Plaid Sandbox · " + c.id.slice(-6),
      ),
  };
}
