import { createContext } from "react";
import type { TrialLinkKind } from "@fin/shared";
type Service = {
  start: (path: string, itemId?: string) => Promise<void>;
  startTrial: (kind: TrialLinkKind) => Promise<void>;
  manageAccounts: (itemId: string, remove?: { id: string; label: string }) => Promise<void>;
  starting: boolean;
  connecting: boolean;
  preparingItemId: string | null;
  activeItemId: string | null;
};
export const LocalLinkContext = createContext<Service | null>(null);
