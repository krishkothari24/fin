import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { LocalLinkContext } from "./local-link-context";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { usePlaidLink as useExternalLink } from "react-plaid-link";
import { isLocal } from "@/lib/local";
import { api } from "@/lib/api";
import { useAuth } from "./use-auth";
import { useToast } from "./use-toast";

const storageKey = "fin.link";
export const clearPendingLink = () => sessionStorage.removeItem(storageKey);
type Session = { linkToken: string; expiration: string; userId: string; itemId?: string };
function restore(userId?: string): Session | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (
      userId &&
      data?.userId === userId &&
      typeof data.linkToken === "string" &&
      Date.parse(data.expiration) > Date.now() &&
      (!data.itemId || /^[a-f0-9-]{36}$/i.test(data.itemId))
    )
      return data;
  } catch {
    /* A blocked or invalid browser session cannot resume the redirect. */
  }
  return null;
}

// This choice is fixed for the lifetime of the build. In local mode the hook
// never loads the external SDK, including while visiting the Accounts page.
const useLink = isLocal ? () => ({ ready: false, open: () => {}, error: null }) : useExternalLink;

export function useLinkSession(resume = false) {
  const local = useContext(LocalLinkContext);
  const { session } = useAuth();
  const userId = session?.user.id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [link, setLink] = useState(() =>
    resume && new URLSearchParams(location.search).has("oauth_state_id") ? restore(userId) : null,
  );
  const [starting, setStarting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [preparingItemId, setPreparingItemId] = useState<string | null>(null);
  const opened = useRef<string | null>(null);
  const submitting = useRef(false);

  const finish = useCallback(() => {
    clearPendingLink();
    setLink(null);
    opened.current = null;
    if (resume) navigate("/accounts", { replace: true });
  }, [resume, navigate]);
  const onExit = useCallback(
    (error: unknown) => {
      if (error) showToast("Connection interrupted. Try again from Accounts.");
      if (!submitting.current) finish();
    },
    [finish, showToast],
  );
  const onSuccess = useCallback(
    async (publicToken: string) => {
      if (!link || link.userId !== userId || submitting.current) return;
      submitting.current = true;
      setConnecting(true);
      try {
        if (link.itemId) await api.post("/items/" + link.itemId + "/reauth-complete");
        else await api.post("/plaid/exchange", { publicToken });
        showToast(
          link.itemId ? "Reconnected. Syncing the latest data." : "Account connected. Syncing your data.",
        );
        await queryClient.invalidateQueries();
      } catch {
        showToast("Check Accounts for the connection status before trying again.");
      } finally {
        finish();
        submitting.current = false;
        setConnecting(false);
      }
    },
    [finish, link, queryClient, showToast, userId],
  );
  const { open, ready, error } = useLink({
    token: link?.linkToken ?? null,
    receivedRedirectUri: resume && link ? window.location.href : undefined,
    onSuccess,
    onExit,
  });
  useEffect(() => {
    if (!link || submitting.current) return;
    if (error) {
      onExit(error);
      return;
    }
    if (ready && opened.current !== link.linkToken) {
      opened.current = link.linkToken;
      open();
    }
  }, [ready, open, link, error, onExit]);

  const start = useCallback(
    async (path: string, itemId?: string) => {
      if (!userId || isLocal || starting || connecting || link) return;
      setStarting(true);
      setPreparingItemId(itemId ?? null);
      try {
        const { linkToken, expiration } = await api.post<{ linkToken: string; expiration: string }>(path);
        const next = { linkToken, expiration, userId, itemId };
        sessionStorage.setItem(storageKey, JSON.stringify(next));
        setLink(next);
      } catch {
        showToast("Could not start Plaid. Check your connection and try again.");
      } finally {
        setStarting(false);
        setPreparingItemId(null);
      }
    },
    [userId, starting, connecting, link, showToast],
  );
  if (local) return { ...local, hasSession: local.starting || local.connecting };
  return {
    start,
    starting: starting || (!!link && !connecting),
    connecting,
    preparingItemId,
    activeItemId: link?.itemId ?? null,
    hasSession: !!link,
  };
}
