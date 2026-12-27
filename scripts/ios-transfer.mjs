// macOS operator path only. No public endpoint in the Mac app. The launcher
// opens a checked, existing trial cluster and closes it even on failure.
import { createRequire, registerHooks } from "node:module";

import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  constants,
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  realpathSync,
  lstatSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { privatePrompts, readLocalPlaid, validatePlaid } from "./local-plaid.mjs";
import { requirePrivate, trialEnv } from "./plaid-trial.mjs";
import { encryptCopy, decryptCopy } from "../apps/web/src/lib/phone-backup.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const api = createRequire(join(root, "apps/api/package.json"));
const web = createRequire(join(root, "apps/web/package.json"));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function check(ok) {
  if (!ok) throw Error("Transfer check failed.");
}

export function loadServices() {
  process.env.FIN_LOCAL_TRIAL = "guided";
  process.env.FIN_PROCESS_ROLE = "api";
  api("ts-node").register({
    project: join(root, "apps/api/tsconfig.json"),
    transpileOnly: true,
    moduleTypes: { "**/*.ts": "cjs" },
  });
  api("reflect-metadata");
}
async function reportResult(request, path) {
  try {
    return await request("GET", path, {});
  } catch (error) {
    // A credit-only profile legitimately has no checking forecast.
    if (path === "/recurring/cash-forecast" && error?.getStatus?.() === 404) return { unavailable: 404 };
    throw error;
  }
}
function parityValue(row) {
  return JSON.parse(
    JSON.stringify(row, (name, value) =>
      name === "asOf" && typeof value === "string" && value.includes("T") ? value.slice(0, 10) : value,
    ),
  );
}

// Restore with the same table whitelist, query services and in-memory
// database as the phone. No personal records are sent to a browser or log.
export async function checkPhoneCopy(payload, expected) {
  const { PrismaClient } = api("@prisma/client");
  const { PGlite } = web("@electric-sql/pglite");
  const { PrismaPGlite } = web("pglite-prisma-adapter");
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return next(
        specifier === "@prisma/client" && context.parentURL?.includes("/apps/web/engine/")
          ? api.resolve("@prisma/client")
          : specifier,
        context,
      );
    },
  });
  const { restore, services, snapshot } = web("./engine/storage.ts");
  hooks.deregister();
  const { PERSONAL_ID } = api("./src/local/identity.ts");
  const { router } = api("./mobile/router.ts");
  const pg = new PGlite();
  const client = new PrismaClient({ adapter: new PrismaPGlite(pg), log: [] });
  try {
    await pg.exec(
      readFileSync(join(root, "apps/api/src/generated/phone.sql"), "utf8") +
        "CREATE TABLE device_sync(account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,cursor_value text, history_through date);",
    );
    await client.$transaction((tx) => restore(tx, payload), { timeout: 90000 });
    const before = JSON.parse(payload);
    const after = JSON.parse(await snapshot(client, PERSONAL_ID));
    // Compare every row, independent of SQL traversal order. Decimal values
    // remain in PostgreSQL's original text on both sides of the transfer.
    const mismatches = [];
    for (const [name, rows] of Object.entries({ ...before.tables, sync: before.sync ?? "[]" })) {
      const actual = name === "sync" ? after.sync : after.tables[name];
      const sorted = (text) =>
        JSON.parse(text, (_k, v, ctx) => (typeof v === "number" ? JSON.rawJSON(ctx.source) : v))
          .map((r) =>
            JSON.stringify(Object.fromEntries(Object.entries(r).sort(([x], [y]) => x.localeCompare(y)))),
          )
          .sort();
      if (!isDeepStrictEqual(sorted(rows), sorted(actual))) mismatches.push(name);
    }
    const request = router(services(client), PERSONAL_ID, { turn: async () => undefined });
    const diffs = [];
    for (const [path, result] of Object.entries(expected)) {
      let actual;
      try {
        actual = await reportResult(request, path);
      } catch {
        diffs.push(path.split("?")[0]);
        continue;
      }
      if (!isDeepStrictEqual(parityValue(actual), parityValue(result))) {
        diffs.push(path.split("?")[0]);
      }
    }
    return {
      tables: Object.keys(before.tables).length,
      queries: Object.keys(expected).length,
      mismatches,
      diffs,
    };
  } finally {
    await client.$disconnect();
    await pg.close();
  }
}

async function collect(url, encryptionKey, owner, progress, expectedItems) {
  check(/^postgresql:\/\/app_runtime:[a-f0-9]{64}@127\.0\.0\.1:55449\/postgres$/.test(url));
  const { PrismaService } = api("./src/prisma/prisma.service.ts");
  const { ConfigService } = api("@nestjs/config");
  const { PERSONAL_ID } = api("./src/local/identity.ts");
  const { deviceCopy } = api("./src/local/device-copy.ts");
  const { open } = api("./src/crypto/envelope.ts");
  const { pinnedKind } = api("./src/local/plaid-trial.ts");
  const { groupedCursors } = api("./src/sync/trial-cursors.ts");
  const { router } = api("./mobile/router.ts");
  const { parityPaths } = api("./scripts/ios-parity-paths.ts");
  const db = new PrismaService(new ConfigService({ DATABASE_URL: url }));
  const key = Buffer.from(encryptionKey, "base64");
  try {
    progress("Checking Mac account isolation");
    const isolated = await db.isRuntimeIsolated();
    if (!isolated) progress("Checking Mac account isolation", { isolated: false });
    check(isolated);
    progress("Reading existing Mac records");
    const withOwner = (fn) =>
      db.withUserContext(PERSONAL_ID, async () => {
        await db.$executeRaw`SET TRANSACTION READ ONLY`;
        return fn();
      });
    const { copy, items } = await withOwner(async () => ({
      copy: await deviceCopy(db, PERSONAL_ID),
      items: await db.plaidItem.findMany({
        where: { userId: PERSONAL_ID, source: "plaid" },
        select: {
          id: true,
          plaidItemId: true,
          accessTokenCiphertext: true,
          transactionsCursor: true,
          lastSyncedAt: true,
          accounts: { select: { id: true, type: true, subtype: true, plaidAccountId: true, currency: true } },
        },
      }),
    }));
    progress("Checking existing connections", {
      items: items.length,
      accounts: items.reduce((n, i) => n + i.accounts.length, 0),
    });
    check(items.length === expectedItems);
    const sync = [];
    const grants = items.map((item) => {
      const pins = item.accounts.map(({ currency, ...pin }) => {
        check(currency === "USD");
        return pin;
      });
      const kind = pinnedKind(pins);
      // The Mac trial already scopes transaction streams to one account each.
      // Keep each original per-account cursor to pick up edits and removals.
      const cursors =
        kind === "bank" && pins.length > 1 ? groupedCursors(item.transactionsCursor, pins) : null;
      for (const pin of pins)
        sync.push({
          account_id: pin.id,
          cursor_value: kind === "bank" ? (cursors ? cursors[pin.id] : item.transactionsCursor) : null,
          history_through:
            kind === "brokerage" && item.lastSyncedAt ? item.lastSyncedAt.toISOString().slice(0, 10) : null,
        });
      return {
        id: item.id,
        item: item.plaidItemId,
        token: open(key, item.accessTokenCiphertext),
        kind,
        pins,
      };
    });
    const payload = JSON.stringify({ ...copy, owner, sync: JSON.stringify(sync) });
    check(!payload.includes("access-production-") && !payload.includes("access-sandbox-"));
    const request = router(db, PERSONAL_ID, { turn: async () => undefined });
    const expected = {};
    for (const path of parityPaths()) {
      progress("Checking Mac reports", { report: path.split("?")[0] });
      expected[path] = await withOwner(() => reportResult(request, path));
    }
    return { payload, grants, expected };
  } finally {
    key.fill(0);
    await db.onModuleDestroy();
  }
}

function simulatorPath({ simulator, project, owner }) {
  check(uuid.test(simulator) && uuid.test(owner) && /^[a-z0-9]{20}$/.test(project));
  const app = "com.krishkothari.fin.dev";
  const container = execFileSync("/usr/bin/xcrun", ["simctl", "get_app_container", simulator, app, "data"], {
    env: trialEnv(),
    encoding: "utf8",
  }).trim();
  const dir = join(container, "Library/Application Support/FinLedger", project);
  const path = join(dir, owner.toLowerCase() + ".sqlite");
  check(realpathSync(path) === path && lstatSync(path).isFile() && lstatSync(path).nlink === 1);
  return path;
}

export function emptyProfile(db) {
  const current = db.prepare("SELECT revision,payload FROM workspace WHERE id=1").get();
  check(current?.revision === 1);
  const old = JSON.parse(current.payload);
  check(old.version === 1 && JSON.parse(old.sync ?? "[]").length === 0);
  for (const [table, rows] of Object.entries(old.tables))
    check(JSON.parse(rows).length === (table === "profiles" ? 1 : 0));
  const profile = JSON.parse(old.tables.profiles)[0];
  check(
    profile &&
      ["allocation", "alert_preferences", "advisor_preferences"].every(
        (k) => Object.keys(profile[k] ?? {}).length === 0,
      ),
  );
  return current;
}

async function installSimulator(job, payload, write) {
  const { DatabaseSync } = await import("node:sqlite");
  if (write) {
    // Stop only this simulator's Fin Dev. Never uninstall or reset it.
    spawnSync("/usr/bin/xcrun", ["simctl", "terminate", job.simulator, "com.krishkothari.fin.dev"], {
      env: trialEnv(),
      stdio: "ignore",
    });
  }
  const path = simulatorPath(job);
  const db = new DatabaseSync(path, { readOnly: !write, allowExtension: false });
  try {
    if (write) db.exec("PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; BEGIN IMMEDIATE;");
    const current = emptyProfile(db);
    const priorOwner = JSON.parse(current.payload).owner;
    check(priorOwner === undefined || priorOwner === job.owner);
    if (!write) return;
    check(JSON.parse(payload).owner === job.owner && Buffer.byteLength(payload) <= 64_000_000);
    const update = db.prepare(
      "UPDATE workspace SET revision=revision+1,payload=? WHERE id=1 AND revision=1 AND payload=?",
    );
    check(update.run(payload, current.payload).changes === 1);
    check(db.prepare("SELECT payload FROM workspace WHERE id=1 AND revision=2").get()?.payload === payload);
    check(db.prepare("PRAGMA integrity_check").get().integrity_check === "ok");
    db.exec("COMMIT");
  } finally {
    db.close();
  }
}

async function encryptedBackup(payload) {
  const dir = join(homedir(), "Library/Application Support/Fin iPhone Backups");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  requirePrivate(dir, true);
  const file = join(dir, "Fin-" + new Date().toISOString().replaceAll(":", "-") + ".finphone");
  const password = await privatePrompts(async (ask) => {
    console.log("Save this new backup password privately. You will need it on your iPhone.");
    for (;;) {
      const value = await ask("Create an iPhone backup password (12 or more characters)");
      if (value.length < 12) {
        console.log("Use at least 12 characters.");
        continue;
      }
      if (value === (await ask("Confirm the iPhone backup password"))) return value;
      console.log("Those did not match. Try again.");
    }
  });
  writeFileSync(file, await encryptCopy(payload, password), { mode: 0o600, flag: "wx", flush: true });
  requirePrivate(file);
  const verified = await decryptCopy(readFileSync(file, "utf8"), password);
  check(verified === payload);
  return { file, verified };
}

// The private request is issued for one approved Supabase profile. Only its
// SHA-256 digest goes into the short-lived server-side import authorization.
export async function prepareTransfer(requestPath) {
  requirePrivate(dirname(requestPath), true);
  check(requirePrivate(requestPath).size <= 2048);
  const job = JSON.parse(readFileSync(requestPath, "utf8"));
  const config = readFileSync(join(root, "apps/web/ios/App/Connected.xcconfig"), "utf8");
  const project = /^FIN_SUPABASE_REF\s*=\s*([a-z0-9]{20})\s*$/m.exec(config)?.[1];
  check(Number.isInteger(job.expected) && job.expected >= 1 && job.expected <= 10);
  check(project && job.project === project && /^fin-move-[a-f0-9]{64}$/.test(job.proof));
  const current = () =>
    check(
      Number.isSafeInteger(job.expires) &&
        Date.now() < job.expires &&
        job.expires - Date.now() <= 2 * 3600_000,
    );
  current();
  await installSimulator(job, null, false);
  loadServices();
  const { transferSchema, validateTransfer } = api("./mobile/production.ts");
  const receipt = join(dirname(requestPath), "progress.json");
  const state = {};
  function progress(stage, fields = {}) {
    if (existsSync(receipt)) requirePrivate(receipt);
    if (stage !== state.stage) console.log("Fin · " + stage);
    Object.assign(state, { stage }, fields);
    writeFileSync(receipt, JSON.stringify(state), { mode: 0o600, flush: true });
  }
  // A prompt left open overnight must expire before asking the owner
  // to unlock a vault for an unusable transfer request.
  const spareTime = 15 * 60_000;
  check(job.expires > Date.now() + spareTime);
  const deadline = setTimeout(
    () => {
      progress("Transfer authorization expired. Request a fresh transfer before unlocking.");
      process.exit(1);
    },
    job.expires - Date.now() - spareTime,
  );
  deadline.unref();
  progress("Waiting for the Mac Fin vault");
  return async ({ home, url, encryptionKey, clone, direct }) => {
    clearTimeout(deadline);
    try {
      current();
      progress("Preparing a temporary database inside the encrypted vault");
      const upgrades = clone.prepare(url, direct);
      progress("Loading the Mac transfer services", { upgrades });
      const { payload, grants, expected } = await collect(
        url,
        encryptionKey,
        job.owner,
        progress,
        job.expected,
      );
      const copy = JSON.parse(payload);
      const counts = Object.fromEntries(
        Object.entries(copy.tables).map(([k, text]) => [k, JSON.parse(text).length]),
      );
      const accounts = grants.reduce((n, g) => n + g.pins.length, 0);
      progress("Comparing Mac and iPhone data", { counts, accounts, report: undefined });
      const parity = await checkPhoneCopy(payload, expected);
      progress("Checking the restored records", { parity });
      check(parity.mismatches.length === 0 && parity.diffs.length === 0 && parity.queries === 25);
      progress("Checking the Plaid account mapping");
      const keys = existsSync(resolve(home, ".env.local"))
        ? readLocalPlaid(home, true)
        : await privatePrompts(async (ask) =>
            validatePlaid({
              PLAID_ENV: "production",
              PLAID_CLIENT_ID: await ask("Plaid client ID"),
              PLAID_SECRET: await ask("Plaid Production secret"),
            }),
          );
      check(keys.PLAID_ENV === "production");
      const data = transferSchema.parse({
        action: "adopt",
        owner: job.owner,
        keys: { client_id: keys.PLAID_CLIENT_ID, secret: keys.PLAID_SECRET },
        grants,
      });
      validateTransfer(data, job.owner, job.expected);
      progress("Creating your encrypted iPhone backup");
      const { file, verified } = await encryptedBackup(payload);
      progress("Verified the encrypted backup", { backup: file });
      current();
      await installSimulator(job, null, false);
      progress(
        "Verifying and transferring " +
          job.expected +
          " existing logins covering " +
          accounts +
          " accounts to Fin on Supabase",
      );
      const response = await fetch("https://" + project + ".supabase.co/functions/v1/fin-live", {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(110000),
        headers: { Authorization: "Bearer " + job.proof, "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      progress("Checking Supabase confirmation", { status: response.status });
      check(response.ok);
      const result = await response.json();
      check(
        result.transferred === job.expected &&
          result.accounts === accounts &&
          Number.isInteger(result.reconnect),
      );
      progress("Restoring the signed-in simulator", {
        transferred: job.expected,
        reconnect: result.reconnect,
      });
      await installSimulator(job, verified, true);
      progress("Restored and verified the simulator. Closing the Mac vault.", { restored: true });
    } catch (error) {
      // Never report exception text, provider payloads, SQL or any user data.
      const reason = error?.code ?? error?.errorCode;
      const code = /^[A-Z0-9_]{2,32}$/.test(reason) ? reason : "CHECK";
      const dbCode = error?.meta?.code;
      const location = error?.stack
        ?.split("\n")
        .filter((s) => !s.includes("at check "))
        .join("\n")
        .match(/ios-transfer\.mjs:(\d+):/)?.[1];
      progress(state.stage, {
        failed: true,
        code,
        location,
        dbCode: /^[A-Z0-9]{5}$/.test(dbCode) ? dbCode : undefined,
      });
      throw Error("Transfer stopped.");
    }
  };
}

// This clone lives only in the mounted vault. A previous Mac version may
// lack a table or RLS policy needed by today's reports. Use the project's
// normal migrations on the clone, then enforce every runtime isolation check.
export function cloneTrial(home) {
  const source = join(home, "postgres");
  requirePrivate(home, true);
  requirePrivate(source, true);
  check(!existsSync(join(source, "postmaster.pid")));
  const path = mkdtempSync(join(home, "transfer-"));
  const info = requirePrivate(path, true);
  function close() {
    const actual = requirePrivate(path, true);
    check(info.dev === actual.dev && info.ino === actual.ino && !existsSync(join(path, "postmaster.pid")));
    rmSync(path, { recursive: true });
  }
  try {
    cpSync(source, path, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      filter: (file) => {
        const stat = lstatSync(file);
        check((stat.isFile() || stat.isDirectory()) && stat.dev === info.dev);
        return true;
      },
    });
  } catch {
    close();
    throw Error("Could not prepare private transfer copy.");
  }
  return {
    path,
    close,
    prepare(url, direct) {
      const admin = new URL(direct);
      check(/^postgresql:\/\/fin_owner:[a-f0-9]{64}@127\.0\.0\.1:55449\/postgres$/.test(direct));
      const query = (sql) =>
        execFileSync(
          "psql",
          [
            "-X",
            "-w",
            "-qAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "fin_owner",
            "-h",
            "127.0.0.1",
            "-p",
            "55449",
            "-d",
            "postgres",
            "-c",
            sql,
          ],
          {
            env: { ...trialEnv(), PGPASSWORD: admin.password },
            stdio: ["ignore", "pipe", "ignore"],
            encoding: "utf8",
          },
        ).trim();
      check(realpathSync(query("SHOW data_directory")) === realpathSync(path));
      const count = () =>
        Number(
          query(
            "select count(*) from public._prisma_migrations where finished_at is not null and rolled_back_at is null",
          ),
        );
      const prior = count();
      const result = spawnSync(
        process.execPath,
        [api.resolve("prisma/build/index.js"), "migrate", "deploy"],
        {
          cwd: join(root, "apps/api"),
          env: { ...trialEnv(), DATABASE_URL: url, DIRECT_URL: direct },
          stdio: "ignore",
          timeout: 60000,
        },
      );
      check(result.status === 0);
      return count() - prior;
    },
  };
}
