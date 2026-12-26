import {randomUUID} from "node:crypto";
import { InvestmentReader } from "../investments/reader";
import { TransactionReader,plaidCode } from "../sync/reader";
import { bankBatch,investmentBatch } from "../local/phone-batches";
import { checkTrialAccounts,checkPinnedAccounts,pinnedKind } from "../local/plaid-trial";
import { PlaidService } from "../plaid/plaid.service";
import { mapCreditCardLiability,mapStudentLoan,mapMortgageLiability } from "../liabilities/liability.mappers";
import { mapTransactionStream } from "../recurring/recurring.mappers";
import { Registry,RelayError,type Connection, type Actor, type Member, type ImportConnection, type Pin } from "./registry";


function verified(pins:Pin[],rows:Awaited<ReturnType<PlaidService["getAccounts"]>>){
  checkPinnedAccounts(pins.map(p=>({...p,plaidAccountId:p.provider})),rows);
}

export class Banks{
  private bank:TransactionReader;
  private investments:InvestmentReader;
  constructor(private store:Registry,private plaid:PlaidService,private extras:{liabilities:boolean;recurring:boolean}){
    this.bank=new TransactionReader(plaid);
    this.investments=new InvestmentReader(plaid);
  }
  // Import reuses existing production Items. Never exchange, create or remove
  // anything at Plaid, even when one connection needs renewed permission.
  async importMac(member:Member,code:string,items:ImportConnection[]){
    if(!this.store.migrationDue(member)||items.length!==this.store.options.macCount||
       this.store.options.realm!=="production"||new Set(items.map(i=>i.item)).size!==items.length||
       new Set(items.map(i=>i.id)).size!==items.length)throw new RelayError(409,"Check the existing connections.");
    const ids=items.flatMap(i=>i.grant.pins.map(p=>p.local));
    if(new Set(ids).size!==ids.length)throw new RelayError(409,"Duplicate account.");
    await Promise.all(items.map(async ({item,kind,grant})=>{
      const {accessToken,pins}=grant;
      if(!accessToken.startsWith("access-production-")||
         pinnedKind(pins.map(p=>({...p,plaidAccountId:p.provider})))!==kind)
        throw new RelayError(409,"Connection mismatch.");
      const error=await this.plaid.verifyExistingItem(accessToken,item);
      if(error!=="ITEM_LOGIN_REQUIRED")verified(pins,await this.plaid.getAccounts(accessToken));
    }));
    await this.store.importMac(member,code,items);
    return {transferred:items.length};
  }
  private async allowed(member:Member){
    if(!member.can_link&&!this.store.options.openLinks)throw new RelayError(403,"A bank invite is required.");
    if(this.store.migrationDue(member))throw new RelayError(409,"Transfer existing connections first.");
    if(await this.store.capacity()===0)throw new RelayError(409,"No new bank connections available.");
  }
  async link(member:Member,kind:Connection["kind"],id?:string){
    if(id){
      const row=await this.store.connection(member.id,id);
      const grant=this.store.credential(row);
      const result=await this.plaid.createUpdateLinkToken(grant.linkUser,grant.accessToken);
      return {linkToken:result.linkToken,update:true};
    }
    await this.allowed(member);
    const linkToken=await this.plaid.mobileLink(member.id,kind,this.extras.liabilities);
    const handoff=await this.store.createHandoff(member,kind,linkToken);
    return {handoff,linkToken,update:false};
  }
  async exchange(member:Member,handoff:string,publicToken:string){
    await this.allowed(member);
    const p=await this.store.linkSession(member,handoff);
    if(!publicToken.startsWith("public-"+this.store.options.realm+"-"))throw new RelayError(409,"Restart Plaid Link.");
    const accountIds=await this.plaid.verifyMobileSelection(p.token,publicToken,p.kind);
    // Do not automatically refund on an ambiguous provider timeout. New Items
    // count against the team limit even if the client loses the reply.
    await this.store.reserveSlot(member,handoff);
    const {itemId,accessToken}=await this.plaid.exchangePublicToken(publicToken);
    try{
      const accounts=await this.plaid.getAccounts(accessToken);
      checkTrialAccounts(p.kind,accounts,accountIds);
      const pins=accounts.map(a=>({provider:a.account_id,local:randomUUID(),type:a.type,subtype:a.subtype??null}));
      const id=await this.store.link(member,itemId,p.kind,{accessToken,pins,linkUser:member.id,days:p.kind==="bank"?730:null});
      return {id};
    }catch(error){
      await this.plaid.removeItem(accessToken);
      throw error;
    }
  }
  async disconnect(owner:string,id:string){
    const row=await this.store.connection(owner,id,true);
    await this.store.db`update fin_mobile.connections set removing=true where owner=${owner} and id=${id}`;
    try{await this.plaid.removeItem(this.store.credential(row).accessToken);}
    catch(e){
      if(plaidCode(e)!=="ITEM_NOT_FOUND"){
        await this.store.audit("disconnect_retry");
        throw new RelayError(503,"Disconnect pending. Retry when the bank is available.");
      }
    }
    await this.store.db`delete from fin_mobile.connections where owner=${owner} and id=${id}`;
  }
  async list(owner:string,active:()=>void){
    const accounts=[];
    const issues:string[]=[];
    for(const row of await this.store.connections(owner)){
      if(row.removing)continue;
      try{
        active();
        const {accessToken,pins,days}=this.store.credential(row);
        const ids=pins.map(p=>p.provider);
        const local=(id:string)=>pins.find(p=>p.provider===id)!.local;
        const rows=await this.plaid.getAccounts(accessToken);
        verified(pins,rows);
        const institution = await this.plaid.getItemInstitution(accessToken)
          .then(id=>id?this.plaid.getInstitutionName(id):null).catch(()=>null);
        const debts=new Map();
        const streams=new Map<string,ReturnType<typeof mapTransactionStream>[]>();
        let recurring=false;
        if(row.kind==="bank" && this.extras.liabilities){
          const result=await this.plaid.liabilities(accessToken).catch(()=>undefined);
          if(result){
            for(const c of result.liabilities.credit??[])if(c.account_id)debts.set(c.account_id,mapCreditCardLiability(c.account_id,c));
            for(const c of result.liabilities.mortgage??[])if(c.account_id)debts.set(c.account_id,mapMortgageLiability(c.account_id,c));
            for(const c of result.liabilities.student??[])if(c.account_id)debts.set(c.account_id,mapStudentLoan(c.account_id,c));
          }else issues.push("Debt details unavailable");
        }
        if(row.kind==="bank" && this.extras.recurring){
          const result=await this.plaid.transactionsRecurring(accessToken).catch(()=>undefined);
          if(result){
            recurring=true;
            for(const direction of ["inflow","outflow"] as const){
              for(const s of result[direction+"_streams" as "inflow_streams"|"outflow_streams"]){
                if(!ids.includes(s.account_id))throw Error("Unexpected stream.");
                const list=streams.get(s.account_id)??[];
                list.push(mapTransactionStream(local(s.account_id),direction,s));
                streams.set(s.account_id,list);
              }
            }
          }else issues.push("Recurring payments unavailable");
        }
        active();
        for(const a of rows){
          const debt=debts.get(a.account_id);
          accounts.push({id:local(a.account_id),connection:row.id,name:a.name,type:a.type,mask:a.mask,subtype:a.subtype,
            institution:(institution??(row.kind==="bank"?"Bank":"Brokerage"))+" · "+row.id.slice(-6),metadata:JSON.stringify({createdAt:row.created_at,days,
              liability:debt?{...debt,accountId:undefined,details:undefined}:undefined,
              recurring:recurring?streams.get(a.account_id)??[]:undefined})});
        }
      }catch(e){
        active();
        issues.push(plaidCode(e)==="ITEM_LOGIN_REQUIRED"?"Reconnect institution "+row.id.slice(-6):"Check institution "+row.id.slice(-6));
      }
    }
    return {accounts,issues};
  }
  async batch(owner:string,id:string,accountId:string,cursor:string|null,active:()=>void){
    const row=await this.store.connection(owner,id);
    const {accessToken,pins}=this.store.credential(row);
    const providerId=pins.find(p=>p.local===accountId)?.provider;
    if(!providerId)throw new RelayError(404,"Unknown account.");
    const deadline=Date.now()+110000;
    const check=()=>{active();if(Date.now()>deadline)throw Error("Timed out.");};
    try{
      const rows=await this.plaid.getAccounts(accessToken);
      verified(pins,rows);
      const a=rows.find(r=>r.account_id===providerId);
      if(!a)throw Error("Missing account.");
      const pin={id:accountId,plaidAccountId:providerId,type:a.type,name:a.name,subtype:a.subtype??null,item:{id}};
      const result=row.kind==="brokerage"?
        await investmentBatch(this.investments,accessToken,pin,{through:cursor??undefined},check):
        await bankBatch(this.bank,this.plaid,accessToken,pin,{cursor},check);
      check();
      await this.store.connection(owner,id);
      return result;
    }catch(e){
      if(plaidCode(e)==="ITEM_LOGIN_REQUIRED")return {state:"reconnect"};
      if(plaidCode(e)==="PRODUCT_NOT_READY")return {state:"preparing"};
      throw e;
    }
  }
}
