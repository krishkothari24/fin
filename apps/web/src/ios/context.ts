import { createContext } from "react";
import type { SpendingReport, Workspace } from "./contract";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ModelStatus } from "./ledger";
import type { useBankSync } from "./use-bank-sync";
import type { AnswerInput, AnswerMode, CloudStatus, GeneratedAnswer } from "./ask-context";
export const DeviceContext = createContext<{
  workspace: Workspace;
  questionModel: ModelStatus;
  cloudStatus: CloudStatus;
  generate: (input:AnswerInput,model:AnswerMode,approved:boolean)=>Promise<GeneratedAnswer>;
  personal: boolean;
  signOutAccount: () => Promise<void>;
  erase: () => Promise<void>;
  bank: ReturnType<typeof useBankSync>;
  spending: UseQueryResult<SpendingReport>;
} | null>(null);
