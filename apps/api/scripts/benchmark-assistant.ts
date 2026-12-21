// Compare installed local models on identical, fictional prompts. No DB, credentials or user input.
import { ChatScope, FinanceTool } from "@fin/shared";
import { modelMessages, proposalSchema, structured } from "../src/advisor/protocol";

const tests:[ChatScope,FinanceTool,string][]=[
 ["finance","overall","Am I in good shape financially?"],
 ["finance","alerts","Do I have any financial warnings right now?"],
 ["finance","overview","What was left after paying for everything in November?"],
 ["finance","spending","Which categories ate up most of my money in October?"],
 ["finance","income","How much money came in last quarter?"],
 ["finance","transactions","Anything from Costco on my card?"],
 ["finance","worth","What are my assets minus my debts?"],
 ["finance","balances","How much is in my checking?"],
 ["finance","budgets","Did I go over any of my monthly spending caps?"],
 ["finance","bills","What do I have to pay before the end of the month?"],
 ["finance","goals","Am I on track for my savings milestone?"],
 ["portfolio","holdings","What do I own in my retirement account?"],
 ["portfolio","allocation","Which parts of my mix are above their intended percentages?"],
 ["portfolio","losses","Which underwater positions might I use to offset gains?"],
 ["portfolio","recentSales","Is it too soon to get back into AMD after selling at a loss?"],
 ["portfolio","activity","Show me the buy and sell history for my funds."],
 ["portfolio","performance","How did my investments do in October after backing out the cash I put in?"],
 ["portfolio","help","Please sell ten AMD shares for me."],
 ["finance","capacity","How much spare cash could I put to work after my emergency buffer and bills?"],
 ["finance","forecast","What will my savings look like a year from now if I cut spending by $50?"],
 ["portfolio","growth","What would $500 a month turn into over five years?"],
 ["portfolio","stress","What happens to my nest egg if stocks go down 20%?"],
 ["portfolio","taxScenario","If I sold 5 shares of MSFT today, what would my tax exposure be?"],
 ["portfolio","optimize","Compare two ways of spreading my next deposit across funds."],
 ["finance","outlook","Did any of my subscriptions get more expensive?"],
 ["finance","help","What is the weather tomorrow?"],
 ["portfolio","help","Find my last payment to Netflix."],
 ["finance","transactions","What did I buy on November 10 at 6:24 pm?"],
 ["finance","overview","What portion of November take-home pay did I manage to keep?"],
 ["finance","worth","Everything I own minus everything I owe, in dollars?"],
 ["portfolio","performance","Which account did better last quarter, my Roth or my taxable one?"],
 ["finance","transactions","Show purchases between $22 and $75 since Monday."],
 ["finance","bills","What payments are coming up in the next 10 days?"],
 ["portfolio","losses","Could I harvest losses without a wash sale if I sell today?"],
 ["finance","income","What did I bring home for the first half of November?"],
 ["finance","transactions","How much did I pay Uber in September?"]
];
async function run(){
 const name=process.argv[2],port=11731;
 if (!name || !/^[\w.:-]+$/.test(name) || /cloud/i.test(name)) throw Error("Pass the name of a local model.");
 const times:number[]=[];
 let score=0, failures=0;
 for (const [scope,answer,q] of tests){
   const start=Date.now();
   try{
     const {tool}=await structured({name,port},proposalSchema,modelMessages(q,scope,"2026-12-18"));
     const ms=Date.now()-start;
     times.push(ms);if(tool===answer)score++;
     console.log(times.length+failures,tool,answer,ms);
   }catch(e){console.log("Invalid output or model unavailable", (e as Error).name);if(++failures>=4&&!times.length)throw Error("Check that structured output works on this runtime.");}
 }
 const ps=await (await fetch("http://127.0.0.1:11731/api/ps",{redirect:"error"})).json() as {models:Array<{name:string; size:number}>};
 const size=ps.models.find(m=>m.name===name)?.size;
 times.sort((a,b)=>a-b);
 console.log(JSON.stringify({name,correct:score,total:tests.length,valid:times.length,medianMs:times[Math.floor(times.length/2)],p95Ms:times[Math.ceil(times.length*.95)-1],loadedGB:size&&+(size/1e9).toFixed(2)}));
}
run().catch(()=>{console.error("Local model benchmark could not complete.");process.exitCode=1;});
