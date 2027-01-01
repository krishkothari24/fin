import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AiRoute } from "@fin/shared";
import { workspaceError, type BankSyncOutcome } from "./ledger";
import type { DeviceBridge, Workspace } from "./contract";

type Status =
  | {
      realm: "sandbox";
      connections: { id: string; demo: boolean; removing: boolean }[];
    }
  | {
      realm: "production";
      connections: { id: string; kind: "brokerage" | "bank" }[];
    };

export function useBankSync(workspace: Workspace, bridge: DeviceBridge | null) {
  const client = useQueryClient();
  const [account, setAccount] = useState<Status>();
  const [needsRestore, setNeedsRestore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState("");
  const [outcomes, setOutcomes] = useState<BankSyncOutcome[] | null>(null);
  const running = useRef(false);
  const mounted = useRef(false);

  const service = useCallback(
    async (action: string, input: unknown = {}) => {
      if (!bridge) throw Error("Unlock Fin first.");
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
    if (
      !["sandbox", "production"].includes(next.realm) ||
      !Array.isArray(next.connections)
    )
      throw Error("Couldn’t verify bank connections.");
    setAccount(next);
    return next;
  }, [service]);

  const run = useCallback(
    async (action: "sync" | "link" | "demo" | "disconnect", id?: string) => {
      if (!bridge || running.current) return;
      running.current = true;
      setBusy(true);
      setProgress(undefined);
      setError("");
      try {
        if (action !== "sync") {
          await service(action, id ? { id } : {});
          setOutcomes(null);
        }
        const status = await refresh();
        if (status.realm === "production") {
          const items = (await workspace.request(
            "GET",
            "/items",
            undefined,
          )) as { id: string; source: string }[];
          const existing = new Set(
            items.filter((i) => i.source === "plaid").map((i) => i.id),
          );
          const missing = status.connections.some((c) => !existing.has(c.id));
          setNeedsRestore(missing);
          if (missing) return;
        } else {
          setNeedsRestore(false);
          if (
            action === "disconnect" ||
            !status.connections.some((c) => !c.removing)
          )
            return;
        }
        for (const wait of status.realm === "production"
          ? [0]
          : [0, 1500, 3000, 6000]) {
          if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
          if (!mounted.current) return;
          const results = await workspace.sync((done,total) => {
            if (!mounted.current || !total) return;
            setProgress({done,total});
            if (done && done < total) {
              // Bank activity can appear immediately, even if a brokerage is slow.
              void client.invalidateQueries({
                predicate: ({queryKey})=>["accounts","transactions","items","net-worth"].includes(String(queryKey[0])),
              });
            }
          });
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
    needsRestore,
    busy,
    progress,
    error,
    outcomes,
    route: undefined as AiRoute | undefined,
    sync: () => run("sync"),
    connect: (mode: "demo" | "link") => run(mode),
    disconnect: (id: string) => run("disconnect", id),
    isLinked: (name: string | null | undefined) =>
      !account ||
      account.realm === "production" ||
      !name?.startsWith("Plaid Sandbox · ") ||
      account.connections.some(
        (c) => name === "Plaid Sandbox · " + c.id.slice(-6),
      ),
  };
}
