import type postgres from "postgres";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import { open,seal } from "../crypto/envelope";
import {Buffer} from "node:buffer";

export class RelayError extends Error{
  constructor(readonly status:number,message:string){super(message)}
}
export const refuse=():never=>{throw new RelayError(401,"Sign in again.")};
export const secret=()=>randomBytes(32).toString("hex");
export const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
export type Actor={id:string;session:string};
export type Member=Actor&{can_link:boolean;planning:boolean;deleting:boolean;imported_at:Date|null};
export type Realm="production"|"sandbox";
export type Kind="bank"|"brokerage";
export type Pin={provider:string;local:string;type:string;subtype:string|null};
export type Grant={accessToken:string;pins:Pin[];linkUser:string;days:number|null};
export type Connection={id:string;owner:string;kind:Kind;sealed:string;created_at:Date;removing:boolean;from_mac:boolean};
export type ImportConnection={id:string;item:string;kind:Kind;created:string;grant:Grant};
export type Options={realm:Realm;clientId:string;key?:Buffer;existing:number;limit:number|null;macOwner?:string;macCount:number;openLinks:boolean};

// postgres.js 3.4.8 types use Omit on the transaction tag, which drops its
// call signature. Restore only the bound, parameterized query overload.
type TransactionTag = (query: TemplateStringsArray, ...values: postgres.ParameterOrFragment<never>[]) => postgres.PendingQuery<postgres.Row[]>;
function tag(transaction: postgres.TransactionSql): TransactionTag {
  return transaction as postgres.TransactionSql & TransactionTag;
}

export class Registry{
  constructor(readonly db:postgres.Sql,readonly options:Options){
    if(options.key&&options.key.length!==32)throw Error("Mobile token key missing.");
  }
  seal(owner:string,id:string,value:unknown){
    if(!this.options.key)throw new RelayError(503,"Secure storage unavailable.");
    return seal(this.options.key,JSON.stringify({id,owner,realm:this.options.realm,value}));
  }
  open<T>(owner:string,id:string,token:string):T{
    if(!this.options.key)throw new RelayError(503,"Secure storage unavailable.");
    const data=JSON.parse(open(this.options.key,token));
    if(data.owner!==owner||data.id!==id||data.realm!==this.options.realm)throw Error("Bad credential scope.");
    return data.value;
  }
  async audit(event:string){
    await this.db`insert into fin_mobile.events(event) values(${event})`;
  }
  async enrollment(actor:Actor,apple?:string){
    // A refresh of the same Auth session never changes another person's binding.
    const grant=apple?this.seal(actor.id,"apple",apple):null;
    const owner=this.options.macOwner===actor.id;
    await this.db.begin(async tx=>{
      const sql=tag(tx);
      await sql`insert into fin_mobile.members (id,active_session,can_link,apple_grant)
        values (${actor.id},${actor.session},${owner},${grant})
        on conflict(id) do update set active_session=excluded.active_session,planning=false,
        apple_grant=coalesce(excluded.apple_grant,fin_mobile.members.apple_grant),
        can_link=fin_mobile.members.can_link or excluded.can_link`;
      await sql`delete from fin_mobile.handoffs where owner=${actor.id} or expires_at<=now()`;
      await sql`delete from fin_mobile.events where created_at<now()-interval '30 days'`;
      await sql`delete from fin_mobile.usage where created_at<now()-interval '90 days'`;
    });
  }
  async member(actor:Actor,allowDeleting=false):Promise<Member>{
    const [row]=await this.db<Member[]>`select m.id,active_session as session,can_link,planning,deleting,imported_at
      from fin_mobile.members m join auth.sessions s on s.id=m.active_session and s.user_id=m.id
      where m.id=${actor.id} and m.active_session=${actor.session}`;
    if(!row)return refuse();
    if(row.deleting&&!allowDeleting)throw new RelayError(409,"Retry account deletion.");
    return row;
  }
  async limit(owner:string){
    const [result]=await this.db`insert into fin_mobile.requests values (${owner},date_trunc('minute',now()),1)
      on conflict(owner) do update set bucket=excluded.bucket,requests=case when fin_mobile.requests.bucket=excluded.bucket
      then fin_mobile.requests.requests+1 else 1 end returning requests`;
    if(result.requests>120)throw new RelayError(429,"Try again in a minute.");
  }
  migrationDue(m:Member){return m.id===this.options.macOwner&&!m.imported_at}
  async invite(actor:Actor) {
    if (actor.id!==this.options.macOwner) return refuse();
    const code=secret();
    await this.db`insert into fin_mobile.invitations(issuer,digest,expires_at)
        values(${actor.id},${hash(code)},now()+interval '24 hours')
        on conflict(issuer) do update set digest=excluded.digest,expires_at=excluded.expires_at`;
    return {code};
  }
  async accept(actor:Actor,code:string) {
    const owner=this.options.macOwner;
    if (!owner || owner===actor.id) throw new RelayError(403,"Check your invite.");
    await this.db.begin(async tx=>{
      const sql=tag(tx);
      const proof=await sql`delete from fin_mobile.invitations where issuer=${owner}
        and digest=${hash(code)} and expires_at>now() returning issuer`;
      if(!proof.count)throw new RelayError(403,"Check your invite.");
      const accepted=await sql`update fin_mobile.members set can_link=true where id=${actor.id}
        and active_session=${actor.session} and not deleting and not can_link returning id`;
      if(!accepted.count)return refuse();
    });
  }
  async capacity(){
    const {realm,clientId,existing,limit}=this.options;
    const client=hash(clientId);
    const [row]=await this.db`insert into fin_mobile.capacity(environment,client_hash,already_used)
      values(${realm},${client},${existing}) on conflict(id) do update set already_used=greatest(fin_mobile.capacity.already_used,excluded.already_used)
      where fin_mobile.capacity.client_hash=excluded.client_hash and fin_mobile.capacity.environment=excluded.environment
      returning already_used+new_items as used`;
    if(!row)throw new RelayError(409,"Check Plaid project and environment.");
    return limit===null?null:Math.max(0,limit-row.used);
  }
  async createHandoff(actor:Actor,kind:Kind|"mac",value:string){
    const id=randomUUID();
    await this.db`insert into fin_mobile.handoffs(id,owner,session_id,kind,secret,expires_at)
      values(${id},${actor.id},${actor.session},${kind},${kind==="mac"?hash(value):this.seal(actor.id,id,value)},
        now()+(${kind==="mac"?10:30}*interval '1 minute'))
      on conflict(owner,kind) do update set id=excluded.id,session_id=excluded.session_id,secret=excluded.secret,expires_at=excluded.expires_at`;
    return id;
  }
  async linkSession(actor:Actor,id:string){
    const [row]=await this.db`select kind,secret from fin_mobile.handoffs where owner=${actor.id} and
      session_id=${actor.session} and id=${id} and kind<>'mac' and expires_at>now()`;
    if(!row)throw new RelayError(409,"Restart bank connection.");
    return {kind:row.kind as Kind,token:this.open<string>(actor.id,id,row.secret)};
  }
  async reserveSlot(actor:Actor,id:string){
    const {limit}=this.options;
    await this.db.begin(async tx=>{
      const sql=tag(tx);
      const taken=await sql`delete from fin_mobile.handoffs h using fin_mobile.members m
        where h.id=${id} and h.kind<>'mac' and h.owner=${actor.id} and h.session_id=${actor.session} and h.expires_at>now()
        and h.owner=m.id and m.active_session=h.session_id and not m.deleting and (m.can_link or ${this.options.openLinks})`;
      if(!taken.count)throw new RelayError(409,"Restart bank connection.");
      const result=await sql`update fin_mobile.capacity set new_items=new_items+1
        where (${limit}::int is null or already_used+new_items<${limit}) returning new_items`;
      if(!result.count)throw new RelayError(409,"No bank connections left.");
    });
  }
  async forMac(code:string){
    const owner=this.options.macOwner;
    if(!owner)return refuse();
    const [row]=await this.db`select session_id from fin_mobile.handoffs where owner=${owner}
      and kind='mac' and secret=${hash(code)} and expires_at>now()`;
    if(!row)return refuse();
    const m=await this.member({id:owner,session:row.session_id});
    if(!this.migrationDue(m))throw new RelayError(409,"Migration already completed.");
    return m;
  }
  async importMac(actor:Actor,code:string,rows:ImportConnection[]){
    // All existing Items and all original account IDs must survive together.
    // This transaction never calls the creation or quota-reservation paths.
    if(actor.id!==this.options.macOwner||rows.length!==this.options.macCount)return refuse();
    await this.db.begin(async tx=>{
      const sql=tag(tx);
      const claim=await sql`update fin_mobile.members set imported_at=now() where id=${actor.id}
        and active_session=${actor.session} and not deleting and imported_at is null returning id`;
      if(!claim.count)return refuse();
      const proof=await sql`delete from fin_mobile.handoffs where owner=${actor.id} and session_id=${actor.session}
        and kind='mac' and secret=${hash(code)} and expires_at>now()`;
      if(!proof.count)return refuse();
      for(const row of rows){
        const token=this.seal(actor.id,row.id,row.grant);
        await sql`insert into fin_mobile.connections(id,owner,item_hash,kind,sealed,from_mac,created_at)
          values(${row.id},${actor.id},${hash(row.item)},${row.kind},${token},true,${row.created})`;
      }
      await sql`insert into fin_mobile.events(event) values ('migrated')`;
    });
  }
  async link(actor:Actor,item:string,kind:Kind,grant:Grant){
    const owner=actor.id;
    const id=randomUUID();
    const token=this.seal(owner,id,grant);
    const added=await this.db`insert into fin_mobile.connections(id,owner,item_hash,kind,sealed)
      select ${id},id,${hash(item)},${kind},${token} from fin_mobile.members
      where id=${owner} and active_session=${actor.session} and not deleting returning id`;
    if (!added.count)return refuse();
    return id;
  }
  connections(owner:string){
    return this.db<Connection[]>`select * from fin_mobile.connections where owner=${owner} order by created_at,id`;
  }
  async connection(owner:string,id:string,removing=false){
    const [row]=await this.db<Connection[]>`select * from fin_mobile.connections where owner=${owner} and id=${id}
      and (not removing or ${removing})`;
    if(!row)throw new RelayError(404,"Connection unavailable.");
    return row;
  }
  credential(row:Connection){return this.open<Grant>(row.owner,row.id,row.sealed)}
  async usage(owner:string,period:string){
    const [row]=await this.db`select coalesce(sum(coalesce(actual,reserved)),0) as charged,count(*) as calls
      from fin_mobile.usage where owner=${owner} and period=${period}`;
    return {charged:Number(row.charged),calls:Number(row.calls)};
  }
  async reserve(actor:Actor,id:string,model:string,nanos:number,perUser:number,global:number){
    const period=new Date().toISOString().slice(0,7);
    return this.db.begin(async tx=>{
      const sql=tag(tx);
      await sql`select pg_advisory_xact_lock(33541485)`;
      const added=await sql`insert into fin_mobile.usage(id,owner,period,model,reserved)
        select ${id},id,${period},${model},${nanos} from fin_mobile.members
        where id=${actor.id} and active_session=${actor.session} and planning and not deleting and
        (select coalesce(sum(coalesce(actual,reserved)),0) from fin_mobile.usage where period=${period} and owner=${actor.id})+${nanos}<=${perUser}
        and (select coalesce(sum(coalesce(actual,reserved)),0) from fin_mobile.usage where period=${period})+${nanos}<=${global}
        on conflict do nothing returning id`;
      return added.count===1;
    });
  }
  async settle(id:string,cost:number,input:number,output:number,providerId?:string){
    const result=await this.db`update fin_mobile.usage set actual=${cost},input_tokens=${input},output_tokens=${output},
      provider_id=${providerId??null} where id=${id} and actual is null`;
    if(!result.count)throw Error("Unknown request.");
  }
}
