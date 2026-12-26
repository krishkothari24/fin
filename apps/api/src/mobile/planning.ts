import {z} from "zod";
import {tools,frontierModels,type FrontierModel} from "@fin/shared";
import { FrontierTurn } from "../advisor/turn";
import { sensitive, blocked } from "../advisor/language";
import { usageMonth,dollars } from "../advisor/usage";
import { Registry,RelayError,type Actor } from "./registry";
import type { Purchases } from "./purchases";

export class Planning{
  constructor(private store:Registry,private purchases:Purchases,
    private config:{key:string;model:FrontierModel;perUser:number;total:number}){}
  async status(owner:string){
    const expires=await this.purchases.refresh(owner);
    const usage=await this.store.usage(owner,usageMonth());
    const remaining=this.config.perUser-usage.charged;
    return {product:this.purchases.product,expires,mode:this.config.model,model:frontierModels[this.config.model].name,
      remaining:dollars(Math.max(0,remaining)),calls:usage.calls,period:usageMonth()};
  }
  async restore(owner:string,input:unknown){
    const proof=z.string().min(16).max(45000).parse(input);
    return {expires:await this.purchases.refresh(owner,proof)};
  }
  async plan(actor:Actor,input:unknown){
    const {id,question,scope,previous}=z.object({id:z.uuid(),question:z.string().min(1).max(600),
      scope:z.enum(["portfolio","finance"]),previous:z.enum(tools).optional()}).strict().parse(input);
    const member=await this.store.member(actor);
    if(!member.planning||sensitive(question)||blocked(question,scope))throw new RelayError(403,"Use built-in analysis.");
    if(await this.purchases.refresh(member.id)<=Date.now())throw new RelayError(402,"Restore your subscription.");
    const {model,key,perUser,total}=this.config;
    const turn=new FrontierTurn({
      reserve:async(_,__,nanos)=>{
        if(!await this.store.reserve(actor,id,model,nanos,perUser,total))return;
        return {key,settle:(cost,usage)=>this.store.settle(id,cost,usage?.input??0,usage?.output??0,usage?.providerId)};
      }
    },{id:member.id},{mode:model,version:id},{model,reason:"manual"},false);
    const proposal=await turn.plan(question,scope,previous?{tool:previous}:undefined);
    await this.store.member(actor);
    return {proposal,receipt:turn.receipt};
  }
}
