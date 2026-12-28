// In-process counterpart of the read and edit controllers. No HTTP, credentials,
// arbitrary SQL or caller-selected identity is exposed to the UI.
import "reflect-metadata";
import { DEFAULT_DASHBOARD_CONFIG, type OnDeviceClassifier, type WidgetId } from "@fin/shared";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { PhonePlanner } from "./phone-planner";
import { z } from "zod";
import type { PrismaService } from "../src/prisma/prisma.service";
import { AccountsService } from "../src/accounts/accounts.service";
import { UpdateAccountDto } from "../src/accounts/dto/update-account.dto";
import { AggregationsService } from "../src/aggregations/aggregations.service";
import { AlertsService } from "../src/alerts/alerts.service";
import { BudgetsService } from "../src/budgets/budgets.service";
import { UpsertBudgetDto } from "../src/budgets/dto/upsert-budget.dto";
import { DashboardService } from "../src/dashboard/dashboard.service";
import { UpdateDashboardConfigDto } from "../src/dashboard/dto/update-dashboard-config.dto";
import { GoalsService } from "../src/goals/goals.service";
import { CreateGoalDto } from "../src/goals/dto/create-goal.dto";
import { UpdateGoalDto } from "../src/goals/dto/update-goal.dto";
import { InvestmentsService } from "../src/investments/investments.service";
import { ListInvestmentTransactionsQuery } from "../src/investments/dto/list-investment-transactions.query";
import { LiabilitiesService } from "../src/liabilities/liabilities.service";
import { ManualAssetsService } from "../src/manual-assets/manual-assets.service";
import { CreateManualAssetDto } from "../src/manual-assets/dto/create-manual-asset.dto";
import { UpdateManualAssetDto } from "../src/manual-assets/dto/update-manual-asset.dto";
import { RecurringService } from "../src/recurring/recurring.service";
import { PaymentsService } from "../src/recurring/payments.service";
import { CashForecastService } from "../src/recurring/cash-forecast.service";
import { ListRecurringQuery } from "../src/recurring/dto/list-recurring.query";
import { PaymentCorrectionDto } from "../src/recurring/dto/payment-correction.dto";
import { TransactionsService } from "../src/transactions/transactions.service";
import { MonthlyCloseService, CloseDecision } from "../src/transactions/monthly-close";
import { ReconciliationService, ConfirmTransfer, ReviewQuery, StatementQuery } from "../src/transactions/reconciliation";
import { ListTransactionsQuery } from "../src/transactions/dto/list-transactions.query";
import { UpdateTransactionDetailDto } from "../src/transactions/dto/update-transaction-detail.dto";
import { SetTransactionSplitsDto } from "../src/transactions/dto/set-transaction-splits.dto";
import { ImportsService } from "../src/imports/imports.service";
import { Balance, CreateAccount, PriceFile, CardFile, HistoryFile } from "../src/imports/input";
import { linkedHistory } from "../src/imports/linked-history";
import { AdvisorMemory } from "../src/advisor/preferences";
import { ReviewService } from "../src/advisor/review";
import { Scenarios } from "../src/advisor/scenarios";
import { planSchema } from "../src/advisor/planner";
import { Advisor } from "../src/advisor/advisor.service";
import type { Frontier } from "../src/advisor/frontier";
import { publicProgress } from "../src/sync/product-status";

function checked<T extends object>(type: new () => T, input: unknown) {
  const value = plainToInstance(type, input);
  const errors = validateSync(value, {whitelist:true, forbidNonWhitelisted:true});
  if (errors.length) throw new BadRequestException("Check " + errors[0].property + " and try again.");
  return value;
}

const chat = z.object({
  question:z.string().trim().min(1).max(600), scope:z.enum(["finance","portfolio"]),
  onDevice:z.boolean().optional(),
  route:z.object({mode:z.enum(["luna","terra","sol"]),version:z.uuid()}).optional(),
  previous:planSchema.optional(), history:z.array(planSchema).max(6).optional()
});

// Only unsaved layouts use the phone order. Imported and customized layouts
// keep the exact order and visibility chosen by the owner.
const first: WidgetId[] = ["net_worth", "cash_flow", "recent_transactions", "accounts"];
const phoneDefaults = {
  ...DEFAULT_DASHBOARD_CONFIG,
  defaultRangeDays: 183,
  widgets: DEFAULT_DASHBOARD_CONFIG.widgets.map(w => ({
    ...w, order: first.includes(w.id) ? first.indexOf(w.id) : w.order,
  })),
};

export function router(db: PrismaService, uid: string, frontier: Pick<Frontier,"turn">, classify?: OnDeviceClassifier) {
  const accounts = new AccountsService(db);
  const dashboard = new DashboardService(db);
  const totals = new AggregationsService(db);
  const budgets = new BudgetsService(db, totals);
  const goals = new GoalsService(db);
  const assets = new ManualAssetsService(db);
  const investments = new InvestmentsService(db);
  const debt = new LiabilitiesService(db);
  const recurring = new RecurringService(db);
  const payments = new PaymentsService(db);
  const forecast = new CashForecastService(db,payments);
  const alerts = new AlertsService(db,debt,recurring,budgets);
  const transactions = new TransactionsService(db);
  const reconciliation = new ReconciliationService(db);
  const close = new MonthlyCloseService(db,reconciliation);
  const imports = new ImportsService(db);
  const memory = new AdvisorMemory(db);
  const reviews = new ReviewService(db,totals,alerts,investments,recurring);
  const scenarios = new Scenarios(db,totals,investments,goals,recurring,debt,reviews);

  return async (method:string, path:string, input:unknown) => {
    const {pathname,searchParams} = new URL(path,"https://device.invalid");
    const q = Object.fromEntries(searchParams);
    const [,resource,id,sub,key,action] = pathname.split("/").map(decodeURIComponent);
    const read = method==="GET", remove=method==="DELETE";
    if(q.month) checked(StatementQuery,{month:q.month});
    switch (resource) {
      case "items": {
        if(remove && id) {
          const item=await db.plaidItem.findFirst({where:{id,userId:uid,source:{in:["import","plaid"]}}});
          if(!item) throw new NotFoundException("Account unavailable.");
          return db.plaidItem.delete({where:{id},select:{id:true}});
        }
        const rows=await db.plaidItem.findMany({where:{userId:uid},select:{id:true,source:true,institutionName:true,status:true,lastSyncedAt:true,syncProgress:true,_count:{select:{accounts:true}}}});
        return rows.map(({_count,syncProgress,...item})=>({...item,accounts:_count.accounts,progress:publicProgress(syncProgress)}));
      }
      case "accounts":
        if(id==="history-coverage") return accounts.coverage(uid,true);
        return read ? accounts.list(uid) : accounts.update(uid,id,checked(UpdateAccountDto,input));
      case "dashboard": return read ? dashboard.getConfig(uid,phoneDefaults) : dashboard.putConfig(uid,checked(UpdateDashboardConfigDto,input));
      case "alerts": return read ? alerts.list(uid) : alerts.save(uid,input);
      case "aggregations":
        switch(id) {
          case "report": return totals.report(uid,q.month);
          case "review": return totals.review(uid,q.month,{includeFlows:true});
          case "net-worth": return totals.netWorth(uid,q.series==="true");
          case "spending": return totals.spendingByCategory(uid,q.startDate,q.endDate);
          case "cash-flow": return totals.cashFlow(uid,q.startDate,q.endDate);
        }
        break;
      case "goals": return read?goals.list(uid):remove?goals.remove(uid,id):id?goals.update(uid,id,checked(UpdateGoalDto,input)):goals.create(uid,checked(CreateGoalDto,input));
      case "manual-assets": return read?assets.list(uid):remove?assets.remove(uid,id):id?assets.update(uid,id,checked(UpdateManualAssetDto,input)):assets.create(uid,checked(CreateManualAssetDto,input));
      case "budgets": return read?budgets.list(uid,q.month):remove?budgets.remove(uid,id):budgets.upsert(uid,id,checked(UpsertBudgetDto,input).monthlyLimit);
      case "liabilities": return debt.listLiabilities(uid);
      case "recurring":
        if(id==="cash-forecast")return forecast.inputs(uid,q.accountId);
        if(id==="payments") return !sub?payments.list(uid):action==="charges"?payments.history(uid,sub,key):payments.save(uid,sub,key,checked(PaymentCorrectionDto,input));
        return recurring.listRecurring(uid,checked(ListRecurringQuery,q));
      case "investments":
        switch(id) {
          case "transactions": return investments.listInvestmentTransactions(uid,checked(ListInvestmentTransactionsQuery,q));
          case "holdings": return investments.listHoldings(uid);
          case "review": return investments.review(uid,q.contribution);
          case "scenario": {
            const body=z.object({contribution:z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).default("0"),skipSymbols:z.array(z.string().max(16)).max(500)}).parse(input);
            return investments.review(uid,body.contribution,body.skipSymbols);
          }
          case "performance": return investments.performance(uid,q.start,q.end,q.accountId?.split(","));
          case "targets": return investments.setTargets(uid,z.object({targets:z.record(z.string(),z.number())}).parse(input).targets);
        }
        break;
      case "transactions":
        switch(id){
          case "monthly-close": return read?close.list(uid,q.month):close.decide(uid,checked(CloseDecision,input));
          case "statement": return reconciliation.statement(uid,q.month);
          case "transfer-review": return reconciliation.review(uid,checked(ReviewQuery,q));
          case "transfer-candidates": return read?reconciliation.candidates(uid,q.month):reconciliation.mark(uid,checked(ConfirmTransfer,input));
          case "merchant-rules": return remove?transactions.removeRule(uid,sub):transactions.rules(uid);
        }
        if(sub==="splits")return remove?transactions.clearSplits(uid,id):transactions.setSplits(uid,id,checked(SetTransactionSplitsDto,input));
        return read?transactions.list(uid,checked(ListTransactionsQuery,q)):transactions.updateDetail(uid,id,checked(UpdateTransactionDetailDto,input));
      case "imports": {
        if(id==="accounts")return imports.create(uid,checked(CreateAccount,input));
        if(id==="prices")return imports.prices(uid,checked(PriceFile,input));
        if(sub==="balance")return imports.balance(uid,id,checked(Balance,input));
        if(sub==="positions")return imports.draft(uid,id);
        if(sub==="history")return linkedHistory(db,uid,id,checked(HistoryFile,input));
        if(sub==="activity" && remove)return imports.removeActivity(uid,id,key);
        if(sub==="transactions" && remove)return imports.removeEntry(uid,id,key);
        const file=checked(CardFile,input);
        return file.cardStatements||file.fillCloses!==undefined?linkedHistory(db,uid,id,file,"import"):imports.run(uid,id,file,true);
      }
      case "advisor": {
        if(id==="memory")return read?memory.get(uid):memory.save(uid,input);
        if(id==="review")return reviews.get(uid);
        const body=chat.parse(input);
        const planner = new PhonePlanner(body.onDevice ? classify : undefined);
        const advisor = new Advisor(db,planner,totals,investments,budgets,goals,recurring,debt,alerts,memory,scenarios,frontier as Frontier,close);
        return advisor.ask({id:uid},body.question,body.scope,body.previous,body.history,body.onDevice ? undefined : body.route);
      }
    }
    throw new NotFoundException("This action isn’t available on the phone.");
  };
}
