import { useCallback, useEffect, useRef, useState } from "react";
import { ledger, workspaceError, type BankSyncOutcome, type LedgerOverview } from "./ledger";

export function useBankSync(updateOverview: (overview: LedgerOverview) => void) {
  const [paired, setPaired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcomes, setOutcomes] = useState<BankSyncOutcome[] | null>(null);
  const running = useRef(false);

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (failure) {
      if ((failure as { code?: string } | null)?.code === "PAIRING_EXPIRED") setPaired(false);
      setError(workspaceError(failure));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  const sync = useCallback(async () => {
    const result = await ledger.syncBankAccounts();
    updateOverview(result.overview);
    setOutcomes(result.outcomes);
  }, [updateOverview]);

  useEffect(() => {
    let active = true;
    void ledger.bankStatus().then(({ paired }) => {
      if (!active) return;
      setPaired(paired);
      if (paired) void run(sync);
    }, (failure: unknown) => {
      if (active) setError(workspaceError(failure));
    });
    return () => { active = false; };
  }, [run, sync]);

  return {
    paired, busy, error, outcomes,
    sync: () => run(sync),
    pair: (address: string, code: string) => run(async () => {
      const result = await ledger.pairBankRelay({ address, code: code.trim() });
      setPaired(result.paired);
      await sync();
    }),
    forget: () => run(async () => {
      await ledger.forgetBankRelay();
      setPaired(false);
      setOutcomes(null);
    }),
  };
}
