import type {AiRoute,FrontierModel} from "@fin/shared";
export type ServiceState={configured:boolean;bound:boolean;connected:boolean;store:boolean;resume:boolean};
export type SpendingReport = {
  connections: { id: string | null; kind: "bank" | "brokerage"; monthlyCents: number }[];
  monthlyCents: number;
};
export interface DeviceBridge {
  owner?: string;
  serviceStatus():Promise<ServiceState>;
  service(input:{action:string;payload:string}):Promise<{payload:string}>;
  relayAccounts():Promise<{accounts:unknown[]}>;
  relayBatch(input:{id:string;investment:boolean;cursor:string|null}):Promise<{payload:string}>;
  readWorkspace(): Promise<{revision:number; payload?:string; legacy?:string}>;
  commitWorkspace(input:{revision:number;payload:string}):Promise<{revision:number}>;
}
export interface Workspace {
  uid:string;
  close():void;
  allowPlanning(mode?:FrontierModel):AiRoute|undefined;
  request(method:string,path:string,input:unknown):Promise<unknown>;
  sync(onProgress?:(done:number,total:number)=>void):Promise<{name:string;state:"ready"|"history"|"error"|"preparing"|"reconnect"}[]>;
  backup():Promise<string>;
  replace(payload:string):Promise<void>;
}
