import type { ChatScope } from "@fin/shared";
import type { DeviceBridge, Workspace } from "./contract";
import type { AnswerMode, CloudStatus, GeneratedAnswer } from "./ask-context";
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type BankSyncOutcome = Awaited<ReturnType<Workspace["sync"]>>[number];
export interface Unlock {
  unlockID: string;
  owner: string;
  email: string;
}
type Scope = Pick<Unlock, "unlockID">;
export type ModelStatus = "available" | "unsupported" | "disabled" | "preparing" | "unavailable";
interface FinLedger {
  askStatus(): Promise<{ status: ModelStatus; cloud?: CloudStatus }>;
  askAnswer(input: { payload:string; model:AnswerMode; approved:boolean } & (Scope | {sample:true})): Promise<GeneratedAnswer>;
  interpretQuestion(input: { question: string; scope: ChatScope } & (Scope | { sample: true })): Promise<unknown>;
  loginStatus(): Promise<{ signedIn: boolean; automatic?: boolean; apple?: boolean }>;
  signInWithGoogle(): Promise<void>;
  signInWithApple(): Promise<void>;
  signOut(scope?: Scope): Promise<void>;
  readWorkspace(scope: Scope): ReturnType<DeviceBridge["readWorkspace"]>;
  commitWorkspace(
    data: Scope & { revision: number; payload: string },
  ): Promise<{ revision: number }>;
  touch(scope: Scope): Promise<void>;
  resetWorkspace(scope: Scope): Promise<void>;
  printReport(): Promise<void>;
  shareFile(input: { name: string; content: string }): Promise<void>;
  unlock(input?: { automatic: boolean }): Promise<Unlock>;
  lock(scope: Scope): Promise<void>;
  bank(
    input: Scope & { action: string; payload: string },
  ): Promise<{ payload: string }>;
  addListener(
    event: "locked" | "foreground",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
}
export const ledger = registerPlugin<FinLedger>("FinLedger");
export function workspaceError(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Fin couldn’t open your accounts. Try again.";
}

// Capture one unlock for the lifetime of this in-memory workspace. Never give a
// stale request the credentials of the person who signed in after it.
export function personalBridge({ unlockID, owner }: Unlock): DeviceBridge {
  const unavailable = async (): Promise<never> => {
    throw Error("Mac pairing is disabled for signed-in profiles.");
  };
  return {
    owner,
    readWorkspace: () => ledger.readWorkspace({ unlockID }),
    commitWorkspace: (input) => ledger.commitWorkspace({ ...input, unlockID }),
    serviceStatus: async () => ({
      configured: true,
      bound: true,
      connected: true,
      store: false,
      resume: false,
    }),
    service: (input) => ledger.bank({ ...input, unlockID }),
    relayBatch: unavailable,
    relayAccounts: unavailable,
  };
}
