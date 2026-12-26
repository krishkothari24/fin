import { Prisma } from "@prisma/client";
import { deviceCopy, financialTables } from "../../api/src/local/device-copy";
import { PERSONAL_ID } from "../../api/src/local/identity";
import type { PrismaService } from "../../api/src/prisma/prisma.service";
import { InputError } from "../src/ios/service-runtime";

export type DeviceDB = Prisma.TransactionClient;
export function services(tx: DeviceDB) {
  // The outer operation is already one transaction on a single-user database.
  return Object.create(tx, {
    withUserContext: {value: (id:string,fn:()=>Promise<unknown>)=>{
      if (!id) throw Error("Missing workspace.");
      return fn();
    }},
    $transaction: {value:async (ops:Promise<unknown>[])=>{
      const result=[];
      for(const op of ops) result.push(await op);
      return result;
    }}
  }) as PrismaService;
}

export async function snapshot(tx:DeviceDB,uid:string) {
  const copy=await deviceCopy(services(tx),uid);
  const [sync]=await tx.$queryRaw<{data:string}[]>`SELECT coalesce(json_agg(s),'[]')::text AS data FROM device_sync s`;
  return JSON.stringify({...copy,sync:sync.data});
}

export async function restore(tx:DeviceDB,payload:string,phase?:(name:string)=>void) {
  const data=JSON.parse(payload);
  if(data?.version!==1 || !data.tables) throw new InputError("Choose a supported Fin backup.");
  for(const name of [...financialTables,"device_sync"]){
    phase?.(name);
    const text=name==="device_sync"?data.sync??"[]":data.tables[name];
    if(typeof text!=="string") throw new InputError("Incomplete backup.");
    if(text==="[]") continue;
    const table=Prisma.raw(name);
    await tx.$executeRaw`INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table},${text}::json)`;
  }
  phase?.("owner");
  const profiles=await tx.profile.findMany({select:{id:true}});
  if(profiles.length!==1||profiles[0].id!==PERSONAL_ID ||
     await tx.plaidItem.count({where:{OR:[{accessTokenCiphertext:{not:""}},{transactionsCursor:{not:null}},{source:{notIn:["import","plaid"]}}]}}))
    throw new InputError("This isn’t a personal Fin backup.");
}
