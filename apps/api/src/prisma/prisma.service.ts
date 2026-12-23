import { Injectable, OnModuleDestroy, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, PrismaClient } from "@prisma/client";
import { prismaTxContext } from "./prisma-context";

/**
 * Keep the base client intact. Prisma builds transaction clients from its own
 * proxy. Patching that proxy makes delegates silently escape the transaction
 * (and its RLS identity), and raw queries recurse back through the patch.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  private readonly client: PrismaClient;
  constructor(@Optional() config?: ConfigService) {
    const trial = process.env.FIN_LOCAL_TRIAL === "guided";
    const url = trial ? config?.getOrThrow<string>("DATABASE_URL") : undefined;
    if (trial && !url) throw new Error("Missing restricted runtime connection.");
    this.client = url ? new PrismaClient({ datasourceUrl: url }) : new PrismaClient();
  }
  private get db(): Prisma.TransactionClient {
    return prismaTxContext.getStore() ?? this.client;
  }

  get profile() {
    return this.db.profile;
  }
  get plaidItem() {
    return this.db.plaidItem;
  }
  get account() {
    return this.db.account;
  }
  get merchantRule() {
    return this.db.merchantRule;
  }
  get transaction() {
    return this.db.transaction;
  }
  get transactionDetail() {
    return this.db.transactionDetail;
  }
  get transactionSplit() {
    return this.db.transactionSplit;
  }
  get balanceSnapshot() {
    return this.db.balanceSnapshot;
  }
  get dashboardConfig() {
    return this.db.dashboardConfig;
  }
  get webhookEvent() {
    return this.db.webhookEvent;
  }
  get security() {
    return this.db.security;
  }
  get holding() {
    return this.db.holding;
  }
  get investmentTransaction() {
    return this.db.investmentTransaction;
  }
  get liability() {
    return this.db.liability;
  }
  get recurringStream() {
    return this.db.recurringStream;
  }
  get recurringCorrection() {
    return this.db.recurringCorrection;
  }
  get manualAsset() {
    return this.db.manualAsset;
  }
  get budget() {
    return this.db.budget;
  }
  get goal() {
    return this.db.goal;
  }

  $queryRaw<T>(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) {
    return this.db.$queryRaw<T>(query, ...values);
  }
  $executeRaw(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) {
    return this.db.$executeRaw(query, ...values);
  }
  async $transaction(operations: Prisma.PrismaPromise<unknown>[]) {
    if (!prismaTxContext.getStore()) return this.client.$transaction(operations);
    const results = [];
    for (const op of operations) results.push(await op);
    return results;
  }
  async onModuleDestroy() {
    await this.client.$disconnect();
  }

  /** Fail closed if a connection pool silently uses an owner role, a
   * migration is missing, or a required policy is disabled. */
  async isRuntimeIsolated(): Promise<boolean> {
    const [row] = await this.client.$queryRaw<Array<{ safe: boolean }>>`
      SELECT current_user='app_runtime' AND NOT r.rolsuper AND NOT r.rolbypassrls
        AND (SELECT count(*)=17 FROM pg_class c
          WHERE c.relnamespace='public'::regnamespace AND c.relrowsecurity AND c.relforcerowsecurity
            AND row_security_active(c.oid)
            AND c.relname IN ('profiles','plaid_items','accounts','transactions','transaction_details',
              'transaction_splits','balance_snapshots','dashboard_configs','holdings','investment_transactions',
              'liabilities','recurring_streams','recurring_corrections','manual_assets','budgets','goals','merchant_rules'))
        AND row_security_active('public.securities'::regclass)
        AND EXISTS(SELECT FROM pg_policies WHERE schemaname='public' AND tablename='securities' AND policyname='own_security')
        AND NOT EXISTS(SELECT FROM pg_policies WHERE schemaname='public' AND tablename='securities' AND policyname='app_runtime_all')
        AND NOT EXISTS(SELECT FROM pg_roles browser WHERE browser.rolname IN ('anon','authenticated')
          AND ((${process.env.FIN_PROCESS_ROLE === "api"} AND EXISTS(SELECT 1 FROM pg_class f WHERE f.relnamespace='public'::regnamespace AND f.relkind='r' AND f.relrowsecurity AND has_any_column_privilege(browser.oid,f.oid,'SELECT')))
            OR has_column_privilege(browser.oid, 'public.plaid_items', 'access_token_ciphertext', 'SELECT')
            OR has_column_privilege(browser.oid, 'public.plaid_items', 'transactions_cursor', 'SELECT')
            OR has_any_column_privilege(browser.oid, 'public.webhook_events', 'SELECT')
            OR has_table_privilege(browser.oid, 'public.plaid_items', 'INSERT,UPDATE,DELETE,TRUNCATE')))
        AS safe FROM pg_roles r WHERE r.rolname=current_user`;
    return row?.safe === true;
  }

  async withUserContext<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    return this.client.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
        return prismaTxContext.run(tx, fn);
      },
      { timeout: 20000, maxWait: 10000 },
    );
  }
}
