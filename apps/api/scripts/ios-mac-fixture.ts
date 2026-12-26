// Generate an isolated Mac export and expected results. The database lives
// only in a new private socket directory and accepts no TCP connections.
import "reflect-metadata";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {resolve,join} from "node:path";
import {PrismaClient} from "@prisma/client";
import {PERSONAL_ID,SAMPLE_ID} from "../src/local/identity";
import {seed} from "../src/local/sample";
import {deviceCopy} from "../src/local/device-copy";
import {today,monthOf} from "../src/calendar";
import {PrismaService} from "../src/prisma/prisma.service";
import {router} from "../mobile/router";

async function fixture(){
  const output=process.argv[2];
  assert(output&&!existsSync(output));
  const bin=process.env.FIN_TEST_PG_BIN??resolve("../../.fin-tools/pgsql-16.16/bin");
  const folder=mkdtempSync("/tmp/fin-pg-phone-");
  const dir=join(folder,"db");
  const run=(name:string,...args:string[])=>execFileSync(join(bin,name),args,{stdio:["ignore","ignore","inherit"],env:{PATH:process.env.PATH,LC_ALL:"C"}});
  let running=false;
  const port="55467";
  try{
    run("initdb","-D",dir,"-A","trust","--no-locale","-E","UTF8","-U","postgres");
    run("pg_ctl","-D",dir,"-l",join(folder,"log"),"-o","-k "+folder+" -p "+port+" -c listen_addresses=''","-w","start");
    running=true;
    run("psql","-X","-v","ON_ERROR_STOP=1","-h",folder,"-p",port,"-U","postgres","-d","postgres","-f","src/generated/phone.sql");
    const datasourceUrl="postgresql://postgres@localhost:"+port+"/postgres?host="+encodeURIComponent(folder);
    process.env.DATABASE_URL=datasourceUrl;
    delete process.env.FIN_LOCAL_TRIAL;
    const db=new PrismaClient({datasourceUrl});
    const mac=new PrismaService();
    try{
      assert.equal((await db.$queryRaw<{dir:string}[]>`SELECT current_setting('data_directory') dir`)[0].dir.replace(/^\/private/,""),dir);
      await db.$transaction(async tx=>{
        await seed(tx);
        await tx.security.updateMany({data:{ownerId:null}});
        await tx.profile.update({where:{id:SAMPLE_ID},data:{id:PERSONAL_ID,email:"fixture-private@example.org"}});
        await tx.plaidItem.updateMany({data:{source:"plaid",accessTokenCiphertext:"NEVER-EXPORT",transactionsCursor:"SECRET-CURSOR"}});
        await tx.profile.create({data:{id:SAMPLE_ID}});
        await tx.manualAsset.create({data:{userId:SAMPLE_ID,name:"NEIGHBOUR",kind:"asset",category:"other",currentValue:"18"}});
        const txn=await tx.transaction.findFirstOrThrow({where:{amount:{gt:1},pending:false}});
        await tx.transactionDetail.upsert({where:{transactionId:txn.id},create:{transactionId:txn.id,note:"Fixture detail",tags:["mac"]},update:{note:"Fixture detail",tags:["mac"]}});
        await tx.transactionSplit.createMany({data:[{transactionId:txn.id,amount:1,categoryOverride:"FOOD_AND_DRINK"},{transactionId:txn.id,amount:txn.amount.minus(1),categoryOverride:"TRAVEL"}]});
        await tx.merchantRule.create({data:{accountId:txn.accountId,merchant:"Fixture rule",category:"TRAVEL"}});
        await tx.manualAsset.create({data:{userId:PERSONAL_ID,name:"Fixture value",kind:"asset",category:"other",currentValue:"12000.0123"}});
      });
      const copy=await mac.withUserContext(PERSONAL_ID,()=>deviceCopy(mac,PERSONAL_ID));
      assert.doesNotMatch(JSON.stringify(copy),/NEVER-EXPORT|SECRET-CURSOR|fixture-private|NEIGHBOUR/);
      const month=monthOf(today(),-1);
      const start=month+"-01";
      const end=today();
      const routes=["/accounts","/dashboard/config","/alerts","/transactions/merchant-rules","/manual-assets","/goals",
        "/aggregations/net-worth?series=true","/aggregations/report?month="+month,"/aggregations/review?month="+month,
        "/transactions/monthly-close?month="+month,"/transactions/statement?month="+month,"/transactions/transfer-review?month="+month,
        "/aggregations/spending?startDate="+start+"&endDate="+end,"/aggregations/cash-flow?startDate="+start+"&endDate="+end,
        "/budgets?month="+month,"/liabilities","/recurring","/recurring/payments","/recurring/cash-forecast",
        "/investments/transactions","/investments/holdings","/investments/review","/investments/performance?start="+start+"&end="+end,
        "/advisor/memory","/advisor/review"];
      const calls=router(mac,PERSONAL_ID,{turn:async()=>undefined});
      const expected:Record<string,unknown>={};
      for(const path of routes){
        try{expected[path]=await mac.withUserContext(PERSONAL_ID,()=>calls("GET",path,{}))}
        catch(e){console.error("Fixture failed at "+path);throw e}
      }
      writeFileSync(output,JSON.stringify({copy,expected}),{mode:0o600,flag:"wx"});
    }finally{await db.$disconnect();await mac.onModuleDestroy()}
  }finally{
    if(running)run("pg_ctl","-D",dir,"-m","fast","-w","stop");
    rmSync(folder,{recursive:true,force:true});
  }
}
void fixture().catch(e=>{console.error(e);process.exitCode=1});
