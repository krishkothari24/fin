import {planner} from "./planning";
import type { AccountDto, OnDeviceClassifier } from "@fin/shared";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "@prisma/client";
import { seed } from "../../api/src/local/sample";
import schema from "../../api/src/generated/phone.sql?raw";
import { Buffer } from "buffer";
import { router } from "../../api/mobile/router";
import { SAMPLE_ID, PERSONAL_ID } from "../../api/src/local/identity";
import { applyBatch, checkpoint, migrate, remoteAccount } from "./sync";
import { services, snapshot, restore, type DeviceDB } from "./storage";
import { InputError } from "../src/ios/service-runtime";
import type { DeviceBridge, Workspace } from "../src/ios/contract";
Object.assign(globalThis, { Buffer });

export async function start(bridge:DeviceBridge|null, classify?: OnDeviceClassifier):Promise<Workspace> {
  const uid=bridge?PERSONAL_ID:SAMPLE_ID;
  const pg=new PGlite();
  const client=new PrismaClient({adapter:new PrismaPGlite(pg) as unknown as NonNullable<ConstructorParameters<typeof PrismaClient>[0]>["adapter"]});
  let closed=false;
  let revision=0;
  let tail=Promise.resolve();
  const teardown=async()=>{await client.$disconnect();await pg.close()};
  // Both native saves and portable backups follow the same profile. Legacy
  // Mac exports have no owner tag and require deliberate file selection.
  async function ownedSnapshot(tx:DeviceDB){
    const payload=await snapshot(tx,uid);
    return bridge?.owner?JSON.stringify({...JSON.parse(payload),owner:bridge.owner}):payload;
  }
  function checkOwner(payload:string){
    const owner=JSON.parse(payload).owner;
    if(owner!==undefined && owner!==bridge?.owner)
      throw new InputError("Sign in with the Fin profile that made this backup.");
  }
  const active=()=>{if(closed)throw new InputError("Unlock Fin again.")};
  const options={timeout:90000,maxWait:10000};
  function enqueue<T>(run:()=>Promise<T>) {
    const next=tail.then(async()=>{
      active();
      try{
        const value=await run();
        active();
        return value;
      }catch(e){
        if(e instanceof InputError)throw e;
        throw new Error("Fin couldn’t finish this action. Check your entries and try again.");
      }
    });
    tail=next.then(()=>{},()=>{});
    return next;
  }
  // Serialize all operations. A failed native commit rejects the transaction
  // and rolls back the in-memory query projection before the next read.
  async function write<T>(run:(tx:DeviceDB)=>Promise<T>) {
    return client.$transaction(async tx=>{
      const value=await run(tx);
      if(bridge) {
        const payload=await ownedSnapshot(tx);
        active();
        revision=(await bridge.commitWorkspace({revision,payload})).revision;
      }
      return value;
    },options);
  }
  let stage="schema";
  try {
    await pg.exec(schema+`
      CREATE TABLE device_sync(account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        cursor_value text, history_through date, saved_at timestamptz, feed_updated_at timestamptz);
    `);
    if(!bridge)await client.$transaction(seed,options);
    else{
      stage="read";
      const saved=await bridge.readWorkspace();
      revision=saved.revision;
      stage="restore";
      if(saved.payload){
        checkOwner(saved.payload);
        await client.$transaction(tx=>restore(tx,saved.payload!,value=>{stage=value}),options);
      }
      else await write(async tx=>{await tx.profile.create({data:{id:uid}});if(saved.legacy)await migrate(tx,saved.legacy)});
    }
  }catch(e){
    await teardown().catch(()=>undefined);
    const reason=e as {code?:string;meta?:{code?:string}};
    const code=String(reason?.meta?.code??reason?.code??"");
    const issue=new Error(stage+(/^(?:[0-9A-Z]{5}|LOCKED|STORAGE|UNIMPLEMENTED|UNAVAILABLE)$/.test(code)?" "+code:e instanceof SyntaxError?" JSON":""));
    issue.name="OpenFailure";
    throw issue;
  }
  const local=planner(bridge);
  return {
    uid,
    allowPlanning:local.allowPlanning,
    close(){if(!closed){local.allowPlanning();closed=true;void tail.then(teardown)}},
    request(method,path,input){
      return enqueue(async()=>{
        const run=(tx:DeviceDB)=>router(services(tx),uid,local,classify)(method,path,input);
        const value=method==="GET"||path==="/advisor"||path==="/investments/scenario"?await run(client):await write(run);
        if (method==="GET" && path==="/accounts" && bridge && Array.isArray(value)) {
          // Only project timestamps from completed, per-account commits. An
          // interrupted refresh of a sibling account must not move this clock.
          // Return epochs. WebKit can interpret an unzoned adapter timestamp
          // as local time even though PostgreSQL already projected it to UTC.
          const rows=await client.$queryRaw<{id:string;saved:number;feed:number|null}[]>`
            SELECT account_id AS id,(extract(epoch from saved_at)*1000)::float8 AS saved,
              (extract(epoch from feed_updated_at)*1000)::float8 AS feed
            FROM device_sync WHERE saved_at IS NOT NULL`;
          const updates=new Map(rows.map(r=>[r.id,r]));
          for(const account of value as AccountDto[]) {
            const update=updates.get(account.id);
            if(update && account.source==="plaid"){
              account.deviceSyncedAt=new Date(update.saved).toISOString();
              account.feedUpdatedAt=update.feed===null?null:new Date(update.feed).toISOString();
            }
          }
        }
        return value===undefined?undefined:JSON.parse(JSON.stringify(value));
      });
    },
    async sync(onProgress){
      if(!bridge)throw new InputError("Open your personal workspace.");
      active();
      const remote=(await bridge.serviceStatus()).connected;
      const {accounts,issues=[]}:{accounts:unknown[];issues?:string[]}=remote?
        JSON.parse((await bridge.service({action:"accounts",payload:"{}"})).payload):await bridge.relayAccounts();
      const results:Awaited<ReturnType<Workspace["sync"]>>=issues.map(name=>({name,state:name.startsWith("Reconnect")?"reconnect":"error"}));
      const pending=accounts.map(account=>remoteAccount.parse(account));
      const total=pending.length;
      let done=0;
      onProgress?.(done,total);
      const fetchAccount=async (a:typeof pending[number])=>{
        active();
        try{
          if(a.requireExisting) {
            const local=await enqueue(()=>client.account.findUnique({where:{id:a.id},include:{item:true}}));
            if(!local||local.itemId!==a.connection||local.item.userId!==uid||local.item.source!=="plaid"||local.type!==a.type||local.subtype!==(a.subtype??null))
              throw new InputError("Restore your Fin backup first.");
            a.name=local.name;
          }
          const cursor=await enqueue(()=>checkpoint(client,a));
          if(remote!==!!a.connection)throw new Error("Account source mismatch.");
          const raw=a.type==="loan"?{state:"ready"}:JSON.parse((remote
            ?await bridge.service({action:"batch",payload:JSON.stringify({connection:a.connection,id:a.id,cursor})})
            :await bridge.relayBatch({id:a.id,investment:a.type==="investment",cursor})).payload);
          active();
          if(raw.state==="preparing"||raw.state==="reconnect")results.push({name:a.name,state:raw.state});
          else if(raw.state==="ready"){
            const state=await enqueue(()=>write(tx=>applyBatch(tx,a,raw,cursor)));
            results.push({name:a.name,state});
          }else throw new Error("Unexpected response.");
        }catch(e){
          active();
          if(["SESSION_EXPIRED","PAIRING_EXPIRED"].includes((e as {code?:string}).code??""))throw e;
          results.push({name:a.name,state:"error"});
        }
        onProgress?.(++done,total);
      };
      // Start cards and checking first. Each institution gets one sequential
      // stream. Different institutions may fetch in parallel, while all local
      // writes, cursor advances and owner checks remain serialized above.
      if(remote && pending.every(a=>a.requireExisting && a.connection)){
        const priority=(a:typeof pending[number])=>a.type==="credit"?0:
          a.type==="depository"?(a.subtype==="checking"?1:2):3;
        pending.sort((a,b)=>priority(a)-priority(b));
        const groups=new Map<string,typeof pending>();
        for(const a of pending){
          const id=a.connection!;
          if(!groups.has(id))groups.set(id,[]);
          groups.get(id)!.push(a);
        }
        const queue=[...groups.values()];
        let fatal:unknown;
        async function worker(){
          while(!fatal && queue.length){
            const group=queue.shift()!;
            for(const a of group){
              if(fatal)return;
              try {await fetchAccount(a)} catch(error){fatal=error;return}
            }
          }
        }
        await Promise.all(Array.from({length:Math.min(3,queue.length)},worker));
        if(fatal) throw fatal;
      } else {
        for(const a of pending)await fetchAccount(a);
      }
      return results;
    },
    backup:()=>enqueue(()=>ownedSnapshot(client)),
    replace:(payload)=>enqueue(()=>write(async tx=>{
      if(!bridge)throw new InputError("Open your personal workspace.");
      checkOwner(payload);
      await tx.$executeRaw`TRUNCATE profiles,securities CASCADE`;
      await restore(tx,payload);
    })),
  };
}
