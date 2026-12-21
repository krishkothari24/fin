/**
 * Exercise browser-role and API-role row isolation with two temporary users.
 * Run via pnpm test:local or against an isolated staging database with
 * pnpm --filter @fin/api e2e:rls. No workers or API services are started.
 */
import { existsSync } from "node:fs";
import { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../src/prisma/prisma.service";
import { PrismaOwnerService } from "../src/prisma/prisma-owner.service";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

/** Run a block as the Supabase `authenticated` role, impersonating `userId`. */
async function asAuthenticated<T>(
  direct: PrismaClient,
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return direct.$transaction(async (tx) => {
    // auth.uid() reads the JWT `sub` from this GUC; set it before switching role.
    const claims = JSON.stringify({ sub: userId, role: "authenticated" });
    await tx.$executeRaw`SELECT set_config('request.jwt.claims', ${claims}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE authenticated`;
    return fn(tx);
  });
}

/**
 * Run a block as `app_runtime`, optionally scoped to `userId` (the same
 * `app.user_id` GUC PrismaService.withUserContext sets in the real app). Pass
 * `undefined` to prove the deny-by-default case: no GUC set at all.
 */
async function asAppRuntime<T>(
  direct: PrismaClient,
  userId: string | undefined,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return direct.$transaction(async (tx) => {
    if (userId) {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
    }
    await tx.$executeRaw`SET LOCAL ROLE app_runtime`;
    return fn(tx);
  });
}

async function main() {
  if (process.env.NODE_ENV !== "test" && existsSync(".env")) process.loadEnvFile();
  assert(
    process.env.NODE_ENV !== "production" && process.env.PLAID_ENV !== "production",
    "Run fixture tests only against a disposable test or staging database",
  );
  assert(process.env.DIRECT_URL && process.env.DATABASE_URL, "Both database URLs are required");
  const direct = new PrismaOwnerService();
  const runtime = new PrismaService();
  const userA = randomUUID();
  const userB = randomUUID();
  const tag = randomUUID().slice(0, 8);

  try {
    assert(await runtime.isRuntimeIsolated(), "Expected an isolated runtime with safe browser grants");
    console.log("1) seed two users, each with item -> account -> txn -> snapshot -> config…");
    for (const uid of [userA, userB]) {
      await direct.profile.create({ data: { id: uid, email: `${uid}@rls.test` } });
      const item = await direct.plaidItem.create({
        data: {
          userId: uid,
          plaidItemId: `it_${tag}_${uid}`,
          accessTokenCiphertext: "ciphertext",
          institutionName: "Test Bank",
        },
      });
      const acct = await direct.account.create({
        data: {
          itemId: item.id,
          plaidAccountId: `ac_${tag}_${uid}`,
          name: "Checking",
          type: "depository",
          currentBalance: "100.00",
        },
      });
      await direct.transaction.create({
        data: {
          accountId: acct.id,
          plaidTransactionId: `tx_${tag}_${uid}`,
          amount: "12.34",
          date: new Date("2026-07-01T00:00:00.000Z"),
          name: "Coffee",
        },
      });
      await direct.balanceSnapshot.createMany({
        skipDuplicates: true,
        data: { accountId: acct.id, date: new Date("2026-07-01T00:00:00.000Z"), current: "100.00" },
      });
      await direct.dashboardConfig.create({ data: { userId: uid, config: {} } });
    }

    console.log("2) Migration owner sees both users -> app unaffected by RLS…");
    const ownerCount = await direct.account.count({
      where: { plaidAccountId: { in: [`ac_${tag}_${userA}`, `ac_${tag}_${userB}`] } },
    });
    assert(ownerCount === 2, `owner should see both accounts, saw ${ownerCount}`);

    console.log("3) AUTHENTICATED user B sees ONLY its own rows…");
    const seen = await asAuthenticated(direct, userB, async (tx) => {
      const accounts = await tx.$queryRawUnsafe<{ plaid_account_id: string }[]>(
        `SELECT plaid_account_id FROM accounts WHERE plaid_account_id LIKE 'ac_${tag}_%'`,
      );
      const items = await tx.$queryRawUnsafe<{ user_id: string }[]>(
        `SELECT user_id FROM plaid_items WHERE plaid_item_id LIKE 'it_${tag}_%'`,
      );
      const txns = await tx.$queryRawUnsafe<{ plaid_transaction_id: string }[]>(
        `SELECT plaid_transaction_id FROM transactions WHERE plaid_transaction_id LIKE 'tx_${tag}_%'`,
      );
      return {
        accounts: accounts.map((r) => r.plaid_account_id),
        items: items.map((r) => r.user_id),
        txns: txns.map((r) => r.plaid_transaction_id),
      };
    });
    assert(
      seen.accounts.length === 1 && seen.accounts[0] === `ac_${tag}_${userB}`,
      `user B must see only its own account, saw ${JSON.stringify(seen.accounts)}`,
    );
    assert(
      seen.items.length === 1 && seen.items[0] === userB,
      `user B must see only its own item, saw ${JSON.stringify(seen.items)}`,
    );
    assert(
      seen.txns.length === 1 && seen.txns[0] === `tx_${tag}_${userB}`,
      `user B must see only its own transaction, saw ${JSON.stringify(seen.txns)}`,
    );
    console.log(`   B saw exactly its own 1 account / 1 item / 1 txn ✓`);

    console.log("4) encrypted access token is NOT selectable via the authenticated path…");
    let tokenBlocked = false;
    try {
      await asAuthenticated(direct, userB, (tx) =>
        tx.$queryRawUnsafe(`SELECT access_token_ciphertext FROM plaid_items LIMIT 1`),
      );
    } catch {
      tokenBlocked = true;
    }
    assert(tokenBlocked, "access_token_ciphertext must NOT be selectable by authenticated");

    console.log("5) webhook_events system table is invisible to authenticated…");
    let webhookBlocked = false;
    try {
      await asAuthenticated(direct, userB, (tx) =>
        tx.$queryRawUnsafe(`SELECT id FROM webhook_events LIMIT 1`),
      );
    } catch {
      webhookBlocked = true;
    }
    assert(webhookBlocked, "webhook_events must NOT be selectable by authenticated");

    console.log("6) Phase 13: app_runtime with NO app.user_id set sees ZERO rows (FORCE RLS)…");
    const noContext = await asAppRuntime(direct, undefined, (tx) =>
      tx.$queryRawUnsafe<{ plaid_account_id: string }[]>(
        `SELECT plaid_account_id FROM accounts WHERE plaid_account_id LIKE 'ac_${tag}_%'`,
      ),
    );
    assert(
      noContext.length === 0,
      `app_runtime with no app.user_id must see nothing, saw ${JSON.stringify(noContext)}`,
    );
    console.log("   0 rows visible with the GUC unset ✓");

    console.log("7) app_runtime scoped to user A sees ONLY A's account…");
    const asA = await asAppRuntime(direct, userA, (tx) =>
      tx.$queryRawUnsafe<{ plaid_account_id: string }[]>(
        `SELECT plaid_account_id FROM accounts WHERE plaid_account_id LIKE 'ac_${tag}_%'`,
      ),
    );
    assert(
      asA.length === 1 && asA[0].plaid_account_id === `ac_${tag}_${userA}`,
      `app_runtime as A must see only A's account, saw ${JSON.stringify(asA)}`,
    );
    console.log("   A saw exactly its own 1 account ✓");

    console.log("8) app_runtime scoped to A cannot write B's account (cross-user write blocked)…");
    const updateResult = await asAppRuntime(direct, userA, (tx) =>
      tx.$executeRawUnsafe(
        `UPDATE accounts SET name = 'hacked' WHERE plaid_account_id = 'ac_${tag}_${userB}'`,
      ),
    );
    assert(updateResult === 0, `update scoped to A must affect 0 of B's rows, affected ${updateResult}`);
    const bAccountUnchanged = await direct.account.findFirst({
      where: { plaidAccountId: `ac_${tag}_${userB}` },
      select: { name: true },
    });
    assert(bAccountUnchanged?.name === "Checking", "B's account must be unmodified");
    console.log("   0 rows affected; B's account unchanged ✓");

    console.log("9) app_runtime scoped to A CAN read the encrypted token column (unlike authenticated)…");
    const tokenReadable = await asAppRuntime(direct, userA, (tx) =>
      tx.$queryRawUnsafe<{ access_token_ciphertext: string }[]>(
        `SELECT access_token_ciphertext FROM plaid_items WHERE plaid_item_id = 'it_${tag}_${userA}'`,
      ),
    );
    assert(tokenReadable.length === 1, "app_runtime as A must be able to read its own item's token column");
    console.log("   token column readable when correctly scoped ✓");

    console.log("\nVerified Supabase and API row-level isolation.");
  } finally {
    try {
      await direct.profile.deleteMany({ where: { id: { in: [userA, userB] } } });
    } finally {
      await Promise.all([direct.$disconnect(), runtime.onModuleDestroy()]);
    }
  }
}

main().catch((err) => {
  console.error("\n❌ RLS E2E FAILED:", err);
  process.exit(1);
});
