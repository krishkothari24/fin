import { z } from "zod";
import { Prisma } from "@prisma/client";
import { today } from "../../api/src/calendar";
import { saveActivity } from "../../api/src/investments/investment-store";
import { PERSONAL_ID } from "../../api/src/local/identity";
import { refreshImportedRecurring } from "../../api/src/imports/recurring";
import { services, type DeviceDB } from "./storage";

const decimal=z.string().regex(/^-?\d{1,20}(?:\.\d{1,8})?$/);
const ID=z.string().min(1).max(512).refine(id=>!/^(:|import:|history:|device:)/.test(id));
const date=z.iso.date();
const optional=z.string().nullish();
const day=(str?:string|null)=>str?new Date(str):null;
const account=z.object({id:z.uuid(),name:z.string().trim().min(1),balance:decimal.nullish(),available:decimal.nullish()});
const feedUpdatedAt=z.iso.datetime().nullish();
export const remoteAccount=z.object({
  id:z.uuid(),name:z.string().trim().min(1),type:z.enum(["depository","credit","investment","loan"]),
  institution:optional,subtype:optional,mask:optional,metadata:optional,connection:z.uuid().optional(),requireExisting:z.boolean().optional()
});
type Remote=z.infer<typeof remoteAccount>;
const entry=z.object({
  id:ID,pendingId:ID.nullish(),amount:decimal,currency:optional,pending:z.boolean(),
  name:z.string().min(1),merchant:optional,date,authorizedDate:date.nullish(),time:optional,
  category:optional,detailedCategory:optional
});
const bank=z.object({
  account:account.extend({type:z.enum(["depository","credit"])}),cursor:z.string().min(1).max(2048),
  startingCursor:optional,historyPending:z.boolean(),removed:z.array(ID),transactions:z.array(entry),feedUpdatedAt
});
const security=z.object({id:ID,name:optional,tickerSymbol:optional,type:optional,currency:optional,
  closePrice:decimal.nullish(),isCashEquivalent:z.boolean()});
const position=z.object({
  accountId:z.uuid(),security,quantity:decimal.nullish(),institutionPrice:decimal.nullish(),
  priceDate:date.nullish(),value:decimal.nullish(),costBasis:decimal.nullish(),currency:optional,
  taxLots:z.array(z.object({acquired:date.nullish(),quantity:decimal.nullish(),basis:decimal.nullish(),value:decimal.nullish(),short:z.boolean()}))
});
const trade=z.object({id:ID,accountId:z.uuid(),security:security.nullish(),type:z.string(),subtype:optional,
  quantity:decimal.nullish(),amount:decimal.nullish(),price:decimal.nullish(),fees:decimal.nullish(),date,name:z.string(),currency:optional});
const investment=z.object({account:account.extend({currency:z.literal("USD")}),holdings:z.array(position),feedUpdatedAt,
  history:z.object({start:date,end:date,transactions:z.array(trade)}).nullish()});
const details=z.object({
  balance:decimal.nullish(),createdAt:z.iso.datetime().optional(),days:z.number().int().nullish(),
  liability:z.object({kind:z.string(),aprPercentage:decimal.nullish(),lastPaymentAmount:decimal.nullish(),
    lastPaymentDate:optional,lastStatementBalance:decimal.nullish(),lastStatementIssueDate:optional,
    minimumPaymentAmount:decimal.nullish(),nextPaymentDueDate:optional,isOverdue:z.boolean().nullish()}).nullish(),
  recurring:z.array(z.object({plaidStreamId:ID,transactionIds:z.array(z.string()),direction:z.enum(["inflow","outflow"]),
    description:z.string(),merchantName:optional,category:optional,frequency:z.string(),status:z.string(),isActive:z.boolean(),
    firstDate:z.string(),lastDate:z.string(),predictedNextDate:optional,averageAmount:decimal.nullish(),lastAmount:decimal.nullish(),currency:optional})).optional()
});
function assert(ok:unknown):asserts ok { if(!ok)throw Error("Invalid account update."); }

async function saveAccount(tx:DeviceDB,a:Remote,balance:string|null,partial:boolean,manual=false,availableBalance?:string|null) {
  const meta=details.parse(JSON.parse(a.metadata??"{}"));
  const found=await tx.account.findUnique({where:{id:a.id},include:{item:true}});
  if(a.requireExisting)assert(found && found.itemId===a.connection && found.subtype===(a.subtype??null));
  const source=manual?"import":"plaid";
  if(found)assert(found.item.source===source&&found.type===a.type&&found.item.userId===PERSONAL_ID&&found.currency==="USD");
  const checkedAt=new Date().toISOString();
  const product=a.type==="investment"?"investments":a.type==="loan"?"liabilities":"transactions";
  const state={status:"good" as const,lastSyncedAt:new Date(),syncProgress:manual?{}:{
    ...((found?.item.syncProgress??{}) as Prisma.JsonObject),
    [product]:{state:partial?"partial":"current",checkedAt}
  }};
  const item=found?await tx.plaidItem.update({where:{id:found.itemId},data:state}):
    await tx.plaidItem.create({data:{...state,source,userId:PERSONAL_ID,institutionName:a.institution??(manual?"On my iPhone":"Linked account"),
      plaidItemId:"device:"+a.id,accessTokenCiphertext:"",transactionsDaysRequested:meta.days,createdAt:meta.createdAt}});
  await tx.account.upsert({where:{id:a.id},create:{id:a.id,name:a.name,mask:a.mask,type:a.type,itemId:item.id,
    subtype:a.subtype??(manual?"checking":null),currentBalance:balance,availableBalance,plaidAccountId:"device:"+a.id},
    update:{currentBalance:balance,availableBalance,mask:a.mask??undefined,subtype:a.subtype??undefined}});
  if(balance!=null) {
    const key={accountId:a.id,date:new Date(today())};
    await tx.balanceSnapshot.upsert({where:{accountId_date:key},create:{...key,current:balance},update:{current:balance}});
  }
  if(meta.liability){
    const l=meta.liability;
    const data={...l,lastPaymentDate:day(l.lastPaymentDate),nextPaymentDueDate:day(l.nextPaymentDueDate),lastStatementIssueDate:day(l.lastStatementIssueDate)};
    await tx.liability.upsert({where:{accountId:a.id},create:{accountId:a.id,...data},update:data});
  }
  if(meta.recurring){
    await tx.recurringStream.deleteMany({where:{accountId:a.id}});
    if(meta.recurring.length)await tx.recurringStream.createMany({data:meta.recurring.map(s=>({...s,accountId:a.id,
      firstDate:new Date(s.firstDate),lastDate:new Date(s.lastDate),predictedNextDate:day(s.predictedNextDate)}))});
  }
}

export async function checkpoint(tx:DeviceDB,a:Remote){
  const [row]=await tx.$queryRaw<{cursor:string|null;through:string|null}[]>`SELECT cursor_value AS cursor,history_through::text AS through FROM device_sync WHERE account_id=${a.id}::uuid`;
  return (a.type==="investment"?row?.through:row?.cursor)??null;
}

async function applyBank(tx:DeviceDB,a:Remote,raw:unknown,cursor:string|null){
  const b=bank.parse(raw);
  assert(b.account.id===a.id && b.account.type===a.type && (b.startingCursor??null)===cursor);
  assert(new Set(b.transactions.map(t=>t.id)).size===b.transactions.length);
  await saveAccount(tx,a,b.account.balance??null,b.historyPending,false,b.account.available??null);
  const removed=new Set(b.removed);
  const posted=new Set(b.transactions.map(t=>t.id));
  for(const t of b.transactions){
    assert(!removed.has(t.id));
    if(!t.pending&&t.pendingId&&removed.has(t.pendingId)&&!posted.has(t.pendingId)){
      await tx.$executeRaw`UPDATE transactions SET plaid_transaction_id=${t.id}
        WHERE account_id=${a.id}::uuid AND pending AND plaid_transaction_id=${t.pendingId}
          AND NOT EXISTS(SELECT 1 FROM transactions WHERE plaid_transaction_id=${t.id})`;
    }
  }
  const rows=b.transactions.map(t=>({...t,currency:t.currency??null}));
  if(rows.length){
    const count=await tx.$executeRaw`INSERT INTO transactions
      (id,account_id,plaid_transaction_id,amount,currency,pending,name,merchant_name,date,authorized_date,purchase_time,pfc_primary,pfc_detailed,updated_at)
      SELECT gen_random_uuid(),${a.id}::uuid,id,amount,currency,pending,name,merchant,date,"authorizedDate",time,category,"detailedCategory",now()
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS r(id text,amount numeric,currency text,pending boolean,name text,merchant text,date date,"authorizedDate" date,time text,category text,"detailedCategory" text)
      ON CONFLICT(plaid_transaction_id) DO UPDATE SET amount=excluded.amount,currency=excluded.currency,pending=excluded.pending,
        name=excluded.name,merchant_name=excluded.merchant_name,date=excluded.date,authorized_date=excluded.authorized_date,
        purchase_time=excluded.purchase_time,pfc_primary=excluded.pfc_primary,pfc_detailed=excluded.pfc_detailed,updated_at=now()
        WHERE transactions.account_id=excluded.account_id`;
    assert(count===rows.length);
  }
  if(removed.size)await tx.transaction.deleteMany({where:{accountId:a.id,plaidTransactionId:{in:b.removed}}});
  await tx.$executeRaw`INSERT INTO device_sync(account_id,cursor_value,saved_at,feed_updated_at)
    VALUES (${a.id}::uuid,${b.cursor},now(),${b.feedUpdatedAt??null}::timestamptz)
    ON CONFLICT(account_id) DO UPDATE SET cursor_value=excluded.cursor_value,
      saved_at=excluded.saved_at,feed_updated_at=excluded.feed_updated_at`;
  return b.historyPending?"history":"ready";
}

async function applyInvestment(tx:DeviceDB,a:Remote,raw:unknown,previous:string|null) {
  const b=investment.parse(raw);
  assert(b.account.id===a.id);
  await saveAccount(tx,a,b.account.balance??null,!b.history);
  const entries=b.history?.transactions??[];
  const securities=new Map<string,z.infer<typeof security>>();
  for(const row of [...entries,...b.holdings]){
    assert(row.accountId===a.id);
    if(row.security)securities.set(row.security.id,row.security);
  }
  const ids=new Map<string,string>();
  for(const [key,{id,...s}] of securities){
    const saved=await tx.security.upsert({where:{plaidSecurityId:key},create:{...s,plaidSecurityId:id},update:s});
    assert(!saved.ownerId);
    ids.set(key,saved.id);
  }
  await tx.holding.deleteMany({where:{accountId:a.id}});
  if(b.holdings.length)await tx.holding.createMany({data:b.holdings.map(h=>({
    accountId:a.id,securityId:ids.get(h.security.id)!,quantity:h.quantity,institutionPrice:h.institutionPrice,
    institutionPriceAsOf:day(h.priceDate),institutionValue:h.value,costBasis:h.costBasis,currency:h.currency??null,
    taxLots:h.taxLots.map(l=>({acquired:l.acquired??null,basis:l.basis??null,quantity:l.quantity??null,value:l.value??null,short:l.short}))
  }))});
  if(b.history){
    const {start,end}=b.history;
    assert(start<=end&&(!previous||end>=previous)&&entries.every(r=>r.date>=start&&r.date<=end));
    await saveActivity(tx,[a.id],start,end,entries.map(r=>({accountId:a.id,securityId:r.security?ids.get(r.security.id)!:null,
      plaidInvestmentTransactionId:r.id,date:new Date(r.date),type:r.type,subtype:r.subtype??null,name:r.name,quantity:r.quantity??null,
      amount:r.amount??null,price:r.price??null,fees:r.fees??null,currency:r.currency??null})));
    await tx.$executeRaw`INSERT INTO device_sync(account_id,history_through,saved_at,feed_updated_at)
      VALUES(${a.id}::uuid,${end}::date,now(),${b.feedUpdatedAt??null}::timestamptz)
      ON CONFLICT(account_id) DO UPDATE SET history_through=excluded.history_through,
        saved_at=excluded.saved_at,feed_updated_at=excluded.feed_updated_at`;
  }
  return b.history?"ready":"history";
}
export async function applyBatch(tx:DeviceDB,a:Remote,raw:unknown,cursor:string|null) {
  assert(await checkpoint(tx,a)===cursor);
  if(a.type==="loan"){
    const meta=details.parse(JSON.parse(a.metadata??"{}"));
    assert(meta.liability);
    await saveAccount(tx,a,meta.balance??null,false);
    return "ready";
  }
  return a.type==="investment"?applyInvestment(tx,a,raw,cursor):applyBank(tx,a,raw,cursor);
}

const money=(units:string)=>new Prisma.Decimal(units).div(10000).toString();
export async function migrate(tx:DeviceDB,legacy:string){
  const tables=JSON.parse(legacy) as Record<string,Record<string,string>[]>;
  for(const acc of tables.accounts){
    const linked=tables.bank_accounts.find(r=>r.account_id===acc.id);
    const entries=tables.transactions.filter(r=>r.account_id===acc.id);
    const balance=linked?(linked.balance_units?money(linked.balance_units):null):
      money(entries.reduce((v,r)=>v-BigInt(r.amount_units),BigInt(acc.opening_units)).toString());
    const a=remoteAccount.parse({id:acc.id,name:acc.name,type:linked?.bank_type??"depository"});
    await saveAccount(tx,a,balance,true,!linked);
    if(entries.length)await tx.transaction.createMany({data:entries.map(r=>({
      id:r.id,accountId:acc.id,name:r.name,date:new Date(r.date),amount:money(r.amount_units),currency:r.currency??null,
      plaidTransactionId:r.provider_id??r.import_key??"device:"+r.id,authorizedDate:day(r.authorized_date),
      purchaseTime:r.purchase_time,pending:r.pending==="1",merchantName:r.merchant,pfcPrimary:r.category,pfcDetailed:r.category_detailed
    }))});
    if(linked)await tx.$executeRaw`INSERT INTO device_sync(account_id,cursor_value) VALUES(${acc.id}::uuid,${linked.sync_cursor})`;
  }
  for(const d of tables.transaction_details)await tx.transactionDetail.create({data:{transactionId:d.transaction_id,
    categoryOverride:d.category_override,note:d.note,tags:JSON.parse(d.tags)}});
  for(const a of tables.accounts)await refreshImportedRecurring(services(tx),PERSONAL_ID,a.id);
  for(const b of tables.monthly_budgets)await tx.budget.create({data:{userId:PERSONAL_ID,category:b.category,monthlyLimit:money(b.limit_units)}});
  for(const m of tables.manual_assets)await tx.manualAsset.create({data:{id:m.id,userId:PERSONAL_ID,name:m.name,kind:m.kind,category:m.category,currentValue:money(m.value_units),notes:m.notes}});
  for(const inv of tables.investment_accounts){
    const account=JSON.parse(inv.payload);
    const a=remoteAccount.parse({...account,type:"investment"});
    const holdings=tables.investment_holdings.filter(r=>r.account_id===inv.id).map(r=>JSON.parse(r.payload));
    const transactions=tables.investment_activity.filter(r=>r.account_id===inv.id).map(r=>JSON.parse(r.payload));
    await applyInvestment(tx,a,{account,holdings,history:inv.history_through?{start:"1900-01-01",end:inv.history_through,transactions}:null},null);
  }
}
