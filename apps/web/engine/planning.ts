import {z} from "zod";
import type {AiReceipt,AiRoute,FrontierModel} from "@fin/shared";
import {blocked,sensitive} from "../../api/src/advisor/language";
import {decomposition,validDecomposition} from "../../api/src/advisor/protocol";
import type {Frontier} from "../../api/src/advisor/frontier";
import type {DeviceBridge} from "../src/ios/contract";

const cost=z.string().regex(/^\d{1,10}(?:\.\d{1,9})?$/);
const receipt=z.object({
  reason:z.literal("manual"),model:z.enum(["luna","terra","sol"]),
  calls:z.int().min(0).max(1),inputTokens:z.int().nonnegative(),outputTokens:z.int().nonnegative(),
  estimatedUsd:cost,reservedUsd:cost,metricsSent:z.literal(false),
  error:z.enum(["limit","credentials","provider","format","rate","timeout","access","storage"]).optional()
}).strict();
const result=z.object({proposal:decomposition.optional(),receipt}).strict();

// A new permission is required after every unlock. The built-in route does
// not even consult the relay. Scope and tool are the only prior context sent.
export function planner(bridge:DeviceBridge|null){
  let granted:AiRoute|undefined;
  const allowPlanning=(mode?:FrontierModel)=>{
    granted=mode&&bridge?{mode,version:crypto.randomUUID()}:undefined;
    return granted;
  };
  const turn:Frontier["turn"]=async(_user,route,question,scope,previous)=>{
    if(!bridge||!granted||!route||granted.mode!==route.mode||granted.version!==route.version||
      route.mode==="local"||route.mode==="auto"||sensitive(question)||blocked(question,scope))return;
    const record:AiReceipt={reason:"manual",model:route.mode,calls:0,inputTokens:0,outputTokens:0,
      estimatedUsd:"0.00",reservedUsd:"0.00",metricsSent:false};
    return {model:route.mode,receipt:record,shareMetrics:false,infer:async()=>undefined,
      plan:async()=>{
        if(granted?.version!==route.version)return;
        try{
          const payload=JSON.stringify({id:crypto.randomUUID(),question,scope,previous:previous?.tool});
          const response=await bridge.service({action:"plan",payload});
          const data=result.safeParse(JSON.parse(response.payload));
          if(!data.success||data.data.receipt.model!==route.mode){record.error="format";return}
          Object.assign(record,data.data.receipt);
          const proposal=data.data.proposal;
          if(record.error||!proposal||!validDecomposition(proposal,question,scope)||record.calls!==1){
            record.error??="format";return;
          }
          return proposal;
        }catch{record.error="provider";return;}
      }
    };
  };
  return {turn,allowPlanning};
}
