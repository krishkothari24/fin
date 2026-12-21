import { LocalLinkContext } from "@/hooks/local-link-context";
import { investmentLink, type TrialLinkKind } from "@fin/shared";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { Modal, ModalActions, ModalCancelButton } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-error";

type Link = {
  id: string;
  expires: number;
  url?: string;
  itemId?: string;
  removeLabel?: string;
  kind: TrialLinkKind | "update" | "manage";
};
const choices: Record<TrialLinkKind, string> = {
  bank: "bank accounts and cards, including checking and savings",
  brokerage: "investment accounts, including brokerages and IRAs",
};
const storage = "fin.local-link";
function restore(): Link | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(storage) ?? "null");
    if (data?.expires > Date.now() && /^[a-f0-9-]{36}$/.test(data.id))
      return { id: data.id, kind: data.kind, itemId: data.itemId, expires: data.expires };
  } catch {
    /* Ignore stale local state. */
  }
  return null;
}
export function LocalLinkProvider({
  mode,
  trial,
  children,
}: {
  mode: "sandbox" | "production";
  trial: boolean;
  children: ReactNode;
}) {
  const [link, setLink] = useState(() => (trial ? null : restore()));
  const [starting, setStarting] = useState(false);
  const [preparingItemId, setPreparingItemId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [opened, setOpened] = useState(false);
  const [review, setReview] = useState<string[] | null>(null);
  const [warning, setWarning] = useState("");
  const [notice, setNotice] = useState("");
  const client = useQueryClient();
  const { showToast } = useToast();
  const committing = useRef(false);
  const clear = useCallback(() => {
    if (!trial) sessionStorage.removeItem(storage);
    setLink(null);
    setConnecting(false);
    setOpened(false);
    setReview(null);
    setWarning("");
  }, [trial]);
  const start = useCallback(
    async (
      path: string,
      itemId?: string,
      selection?: TrialLinkKind | "manage",
      remove?: { id: string; label: string },
    ) => {
      if (starting || link || committing.current) return;
      setNotice("");
      setStarting(true);
      setPreparingItemId(itemId ?? null);
      const kind =
        selection ?? (itemId ? "update" : path === "/plaid/investment-link-token" ? "brokerage" : "bank");
      try {
        const result = await api.post<{ id: string; url: string; expires: number }>("/local/link", {
          kind,
          itemId,
          removeAccountId: remove?.id,
        });
        if (!/^http:\/\/127\.0\.0\.1:\d+\/#\w{64}$/.test(result.url)) throw Error("Invalid Link URL");
        // Refreshes can resume polling without storing the handoff URL or any provider token.
        if (!trial)
          sessionStorage.setItem(
            storage,
            JSON.stringify({ id: result.id, expires: result.expires, itemId, kind }),
          );
        setLink({ ...result, itemId, kind, removeLabel: remove?.label });
      } catch (error) {
        if (trial) {
          setNotice(
            error instanceof ApiRequestError && [400, 409, 503].includes(error.body.statusCode)
              ? error.message
              : "Couldn’t start Link. Check your Production credentials, product access and internet connection.",
          );
          return;
        }
        showToast(
          error instanceof ApiRequestError && error.body.statusCode === 409
            ? error.message
            : "Couldn’t start Plaid. Check your keys, access and internet connection.",
        );
      } finally {
        setStarting(false);
        setPreparingItemId(null);
      }
    },
    [link, showToast, starting, trial],
  );
  const commit = useCallback(
    async (pending: Link, confirm: boolean, active: () => boolean) => {
      if (committing.current) return;
      committing.current = true;
      setConnecting(true);
      let waiting = false;
      try {
        const result = await api.post<{
          reviewAccounts?: string[];
          accountsConnected?: number;
          added?: number;
          removed?: number;
        }>("/local/link/" + pending.id + (confirm ? "/confirm" : "/finish"));
        if (!active()) return;
        if (trial && result?.reviewAccounts?.length) {
          waiting = true;
          setReview(result.reviewAccounts);
          return;
        }
        if (pending.kind === "manage") {
          const { added, removed } = result;
          if (!added && !removed) {
            setNotice(
              "Plaid returned the same accounts. Nothing changed in Fin. If no picker appeared, review sharing permissions at your institution. Disconnect removes the entire connection.",
            );
          } else {
            showToast(`Account selection updated. ${added} added, ${removed} removed.`);
          }
          return;
        }
        const count = result?.accountsConnected;
        showToast(
          trial && count
            ? `Connected ${count} account${count === 1 ? "" : "s"}. Syncing now.`
            : "Connected. Fin is syncing your accounts.",
        );
      } catch (error) {
        if (!active()) return;
        if (trial)
          setNotice(
            error instanceof ApiRequestError && [400, 409, 503].includes(error.body.statusCode)
              ? error.message
              : pending.kind === "manage"
                ? "Fin couldn’t confirm this change. Review permissions at your institution and check Connected Accounts before trying again."
                : "Fin couldn’t confirm the result. Check Connected Accounts and Plaid Dashboard before attempting another link.",
          );
        else showToast("Check Accounts before trying again. This connection may already be saved.");
      } finally {
        committing.current = false;
        if (active()) {
          if (waiting) setConnecting(false);
          else {
            clear();
            if (pending.kind === "manage") client.removeQueries({ type: "inactive" });
            void client.invalidateQueries();
          }
        }
      }
    },
    [clear, client, showToast, trial],
  );
  useEffect(() => {
    if (!link || review) return;
    const path = "/local/link/" + link.id;
    let stopped = false;
    let checking = false;
    let timer: number;
    async function check() {
      if (stopped || committing.current || checking) return;
      checking = true;
      try {
        const { status } = await api.get<{ status: string }>(path);
        if (stopped) return;
        setWarning("");
        if (status === "success") {
          await commit(link!, false, () => !stopped);
          return;
        }
        if (status === "open") setOpened(true);
        if (status === "error" || status === "canceled") {
          clear();
          showToast(status === "error" ? "Plaid couldn’t finish the connection." : "Connection canceled.");
          return;
        }
      } catch (error) {
        if (stopped) return;
        if (
          (error instanceof ApiRequestError && [401, 404].includes(error.body.statusCode)) ||
          Date.now() >= (link?.expires ?? 0)
        ) {
          clear();
          showToast("Connection expired. Start again from Accounts.");
          return;
        }
        setWarning("Waiting for the local server to respond…");
      }
      checking = false;
      if (!stopped) timer = window.setTimeout(check, 1800);
    }
    timer = window.setTimeout(check, 500);
    const resume = () => {
      if (!document.hidden) {
        window.clearTimeout(timer);
        timer = window.setTimeout(check, 200);
      }
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [clear, commit, link, review, showToast]);
  function cancel() {
    if (!link || committing.current) return;
    void api.delete("/local/link/" + link.id).catch(() => {});
    clear();
  }
  return (
    <LocalLinkContext.Provider
      value={{
        start,
        startTrial: (kind) => start("", undefined, kind),
        manageAccounts: (itemId, remove) => start("", itemId, "manage", remove),
        starting: starting || !!link,
        connecting,
        preparingItemId,
        activeItemId: link?.itemId ?? null,
      }}
    >
      {children}
      <Modal
        open={!!notice}
        onOpenChange={(open) => {
          if (!open) setNotice("");
        }}
        title="Check your Plaid connection"
        description={notice}
      >
        <ModalActions>
          <ModalCancelButton>Close</ModalCancelButton>
        </ModalActions>
      </Modal>
      <Modal
        open={!!link}
        onOpenChange={(open) => {
          if (!open) cancel();
        }}
        title={
          connecting
            ? "Saving your connection…"
            : review
              ? "Review shared accounts"
              : opened
                ? "Finish in the Plaid tab"
                : link?.kind === "manage"
                  ? "Manage accounts in Plaid"
                  : link?.kind === "update"
                    ? "Reconnect with Plaid"
                    : trial
                      ? "Connect with Plaid"
                      : link?.kind === "brokerage"
                        ? "Connect a brokerage"
                        : "Connect a bank or card"
        }
        description={
          trial
            ? "Plaid Production · Real financial data"
            : mode === "sandbox"
              ? "Plaid Sandbox · Use test credentials only."
              : "Plaid Production · Real account connection."
        }
      >
        <div className="space-y-3 text-sm leading-relaxed text-text-secondary" role="status">
          {connecting ? (
            <p>Fin is checking which accounts were shared.</p>
          ) : review ? (
            <>
              <p>
                {link?.kind === "manage"
                  ? "Plaid returned a different list without reporting the account picker. Apply it only if these are the accounts you want to keep."
                  : "Plaid didn’t report an account picker. Continue only if you want to connect every account below."}
              </p>
              <ul className="max-h-48 divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border-subtle bg-surface px-3 text-text-primary">
                {review.map((label, index) => (
                  <li className="break-words py-2" key={index}>
                    {label}
                  </li>
                ))}
              </ul>
              <p>
                {link?.kind === "manage"
                  ? "Applying this list deletes history for deselected accounts. Cancel leaves local data unchanged. Your institution’s sharing permissions may already have changed."
                  : "Cancel to stop before Fin requests an access token. You can change sharing permissions at your institution."}
              </p>
            </>
          ) : opened ? (
            <p>
              Keep this page open. Some institutions skip the account picker. If you approved access, wait for
              Fin to confirm the connection before trying again.
            </p>
          ) : trial ? (
            <>
              {link?.kind === "manage" ? (
                <>
                  {link.removeLabel ? (
                    <p>
                      In Plaid or at your institution, deselect only <strong>{link.removeLabel}</strong>.
                      Leave all other accounts selected.
                    </p>
                  ) : (
                    <p>In Plaid or at your institution, leave only the accounts you want to keep selected.</p>
                  )}
                  <p>
                    When you finish, Fin permanently deletes the history, notes and holdings for deselected
                    accounts. The accounts you keep stay connected.
                  </p>
                  <p>
                    Your institution may ask you to sign in again to confirm sharing. If you can’t choose
                    accounts, cancel and check your institution’s sharing settings.
                  </p>
                </>
              ) : link && link.kind !== "update" ? (
                <>
                  <p>
                    Select your USD <strong className="text-text-primary">{choices[link.kind]}</strong> in
                    Plaid. Review which accounts you’re sharing before you approve.
                  </p>
                  <p>
                    {investmentLink(link.kind)
                      ? "Fin requests balances, holdings and up to 24 months of investment activity."
                      : "Fin requests balances and up to 730 days of transactions."}{" "}
                    A new connection can use a Trial slot even if you remove it.
                  </p>
                </>
              ) : (
                <p>Restore access to the same accounts. Cancel if asked to share additional accounts.</p>
              )}
              <p>Keep this tab open.</p>
            </>
          ) : (
            <>
              <p>
                Plaid opens in a separate tab. Choose which accounts to share there and keep this Fin tab
                open.
              </p>
              <p>
                {link?.kind === "brokerage"
                  ? "Fin will import balances, holdings and investment activity."
                  : link?.kind === "update"
                    ? "Use this to restore access to the existing connection."
                    : "Fin will import balances and transactions, including any available debt details and investment holdings."}
              </p>
              {link?.kind !== "update" && (
                <p>
                  Already linked this institution? Use Refresh in Settings to avoid counting the same account
                  twice.
                </p>
              )}
            </>
          )}
          {!opened && !connecting && !link?.url && <p>Return to the Plaid tab or cancel here to restart.</p>}
          {warning && <p className="text-alert">{warning}</p>}
        </div>
        {!connecting && (
          <ModalActions>
            <ModalCancelButton>Cancel</ModalCancelButton>
            {link && review ? (
              <button type="button" className="primary" onClick={() => void commit(link, true, () => true)}>
                {link.kind === "manage" ? "Apply changes" : `Connect ${review.length} accounts`}
              </button>
            ) : (
              link?.url &&
              !opened && (
                <a className="primary" rel="noopener noreferrer" target="_blank" href={link.url}>
                  Open Plaid <ExternalLink size={15} />
                </a>
              )
            )}
          </ModalActions>
        )}
      </Modal>
    </LocalLinkContext.Provider>
  );
}
