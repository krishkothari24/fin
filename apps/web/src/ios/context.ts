import {createContext} from "react";
import type {Workspace} from "./contract";
import type {useBankSync} from "./use-bank-sync";
export const DeviceContext=createContext<{workspace:Workspace;personal:boolean;signOutAccount:()=>Promise<void>;erase:()=>Promise<void>;bank:ReturnType<typeof useBankSync>}|null>(null);
