// Private dev stack. Never point migrations or the sample seed at an inherited DB.
import { selectPostgres, privateBin, databaseVersion } from "./private-postgres.mjs";
import { readLocalPlaid } from "./local-plaid.mjs";
import { watchTrialIdle } from "./trial-idle.mjs";
import { forwardHistory, requestHistory } from "./trial-history.mjs";
import { checkDependencies, monitorDependencies } from "./dependency-check.mjs";
import {
  mountTrial,
  trialCredentials,
  trialEnv,
  trialSocket,
  trialRoot,
  requirePrivate,
  replaceCode,
  watchTrialCodes,
} from "./plaid-trial.mjs";
import { backup, recover, upgradeDatabase } from "./local-backup.mjs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  realpathSync,
  openSync,
  closeSync,
  lstatSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { createConnection, createServer } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

process.umask(0o077);
// A one-shot transfer needs the existing vault and isolated database only.
// Never run migrations on the source, launch Fin, start its worker or seed data.
let phoneJob;
if (process.argv[2] === "--trial" && process.argv[3] === "--to-ios") {
  if (process.argv.length !== 5) throw Error("Supply the private transfer request file.");
  const { prepareTransfer } = await import("./ios-transfer.mjs");
  phoneJob = await prepareTransfer(resolve(process.argv[4]));
  process.argv.splice(3);
}
// Statement arguments are data, never launcher switches. Finish PDF work
// before unlocking a real vault, without starting the app or loading Plaid.
let statementJob;
if (process.argv[2] === "--trial" && ["--wells", "--capital-one"].includes(process.argv[3])) {
  const capitalOne = process.argv[3] === "--capital-one";
  const { statementArguments, readCapitalOneBatch, readWellsBatch, describeStatementBatch } =
    await import("./statement-batch.mjs");
  const args = statementArguments(process.argv.splice(3).slice(1));
  const batch = await (capitalOne ? readCapitalOneBatch : readWellsBatch)(args.files);
  console.table(describeStatementBatch(batch));
  if (args.check) process.exit(0);
  if (args.receipt) {
    requirePrivate(dirname(args.receipt), true);
    if (lstatSync(args.receipt, { throwIfNoEntry: false })) throw Error("Choose a new receipt path.");
  }
  requirePrivate(trialRoot, true);
  requirePrivate(resolve(trialRoot, "Fin.asif"));
  statementJob = { batch, options: args.options, receipt: args.receipt };
}
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const test = process.argv.includes("--test");
const trialCheck = process.argv.includes("--trial-check");
const trialBrowser = trialCheck && process.argv.includes("--browser");
const trial = trialCheck || process.argv.includes("--trial");
if (
  trial &&
  process.argv
    .slice(2)
    .some(
      (x) => !(trialCheck ? ["--trial-check", "--browser"] : ["--trial", "--status", "--stop"]).includes(x),
    )
)
  throw Error("Use the trial launcher on its own.");
const hostedTest = test && process.argv.includes("--hosted-only");
const upgrade = !test && process.argv.includes("--upgrade");
const connected = !test && !upgrade && process.argv.includes("--connected");
const build = !upgrade && !process.argv.includes("--skip-build");
// A checkout-private Unix socket lets another terminal request graceful
// shutdown. No process is selected by PID or by which port it listens on.
const socketPath = trial ? trialSocket : ".fin-local/launcher.sock";
function control(command) {
  return new Promise((resolve, reject) => {
    let message = "";
    const connection = createConnection(socketPath, () => connection.write(command + "\n"));
    connection.setTimeout(30000, () => connection.destroy(Error("Local launcher did not respond.")));
    connection.on("data", (part) => {
      message += part;
    });
    connection.on("error", (err) =>
      ["ENOENT", "ECONNREFUSED"].includes(err.code) ? resolve(null) : reject(err),
    );
    connection.on("end", () => resolve(message.trim()));
  });
}
const stop = !test && process.argv.includes("--stop");
let dependencies;
let dependencyStatus = "";
let stopMonitoring;
function reportDependencies(result) {
  dependencies = result;
  dependencyStatus = result.message + " Checked " + new Date().toISOString();
  if (result.exit) console.warn("Fin · Security warning · " + dependencyStatus);
  else console.log("Fin · " + dependencyStatus);
}
if (trial && !trialCheck) {
  const state = await control(stop ? "stop" : "details");
  if ((statementJob || phoneJob) && state) throw Error("Close Fin and let the trial vault eject before importing.");
  if (stop || process.argv.includes("--status") || state) {
    console.log(state ?? "The Plaid trial is stopped.");
    process.exit(0);
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("Start the Plaid trial in a private interactive Terminal.");
  // Never run a network check for status, stop, or a disposable trial.
  if (phoneJob) {
    requirePrivate(trialRoot, true);
    requirePrivate(resolve(trialRoot, "Fin.asif"));
    console.log("Fin · Transfer existing bank connections. No new bank sign-in is needed.");
  } else if (statementJob) {
    console.log(
      "Fin · Offline statement " +
        (statementJob.options.apply ? "import" : "preview") +
        ". No bank login needed.",
    );
    if (spawnSync("pnpm", ["api:build"], { env: trialEnv(), stdio: "ignore" }).status !== 0)
      throw Error("Build failed before unlock. Run pnpm api:build to check the installation.");
  } else {
    console.log("Fin · Checking dependency advisories before unlocking the vault…");
    reportDependencies(await checkDependencies());
  }
}
const vault = trial ? await mountTrial(trialCheck) : undefined;
const home = vault?.home ?? (test ? mkdtempSync(resolve(tmpdir(), "fin-test-")) : resolve(".fin-local"));
if (existsSync(resolve(home, "upgrade-in-progress")))
  throw Error("An upgrade was interrupted. See docs/SECURITY.md before starting.");
selectPostgres(home);
if (!test && process.argv.includes("--status")) {
  console.log(
    (await control("details")) ??
      "Fin is stopped in this checkout. Run pnpm local:start to open it without bank sync.",
  );
  process.exit(0);
}
let data = resolve(home, "postgres");
let transferCopy;
if (statementJob || phoneJob) {
  requirePrivate(data, true);
  for (const key of ["db-key", "runtime-key"]) requirePrivate(resolve(home, key));
  if (phoneJob) requirePrivate(resolve(home, "encryption-key"));
  if (!databaseVersion(home)) throw Error("This import needs an existing trial database.");
}
const activeCluster = () =>
  existsSync(resolve(data, "PG_VERSION")) && spawnSync("pg_ctl", ["-D", data, "status"]).status === 0;
function announce(message) {
  if (process.connected) process.send({ ready: message });
  else console.log(message);
}
if (!test && !trial) {
  const state = await control(stop ? "stop" : "status");
  if (state && !stop && !upgrade && state.includes("Plaid enabled") !== connected)
    throw Error("Fin is already running in another mode. Run pnpm local:stop before switching.");
  if (upgrade && state) throw Error("Stop this workspace with pnpm local:stop before upgrading.");
  if (upgrade) {
    const major = databaseVersion(home);
    if (major === "16") {
      console.log("Workspace already uses PostgreSQL 16.");
      process.exit(0);
    }
    if (!["14", "15"].includes(major)) throw Error("Upgrade requires an existing 14 or 15 workspace.");
    if (!existsSync(resolve(privateBin, "pg_ctl"))) throw Error("Run pnpm local:postgres first.");
  }
  if (state || (stop && !activeCluster())) {
    announce(state ?? "No active Fin launcher in this checkout.");
    if (process.connected) process.disconnect();
    process.exit(0);
  }
}
mkdirSync(home, { recursive: true });
const homeInfo = lstatSync(home);
if (!homeInfo.isDirectory() || homeInfo.uid !== process.getuid() || homeInfo.mode & 0o077)
  throw Error("Use a private .fin-local directory owned by your OS user (chmod 700 .fin-local).");
const credentials = connected ? readLocalPlaid(home) : undefined;
const mode = trial
  ? " · Plaid Production trial · encrypted workspace"
  : credentials
    ? " · Plaid enabled (" + credentials.PLAID_ENV + ")"
    : " · bank sync off";
if (!test && !stop && process.argv.includes("--background")) {
  const log = resolve(home, "app.log");
  const fd = openSync(log, "a", 0o600);
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), ...(connected ? ["--connected"] : [])],
    {
      detached: true,
      stdio: ["ignore", fd, fd, "ipc"],
    },
  );
  closeSync(fd);
  const message = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("message", (m) => resolve(m.ready));
    child.once("exit", () => reject(Error("Could not start Fin. Check " + log)));
  });
  if (child.connected) child.disconnect();
  child.unref();
  console.log(message);
  process.exit(0);
}
const pgPort = trialCheck ? 55450 : trial ? 55449 : test ? 55440 : 55439;
const port = trialCheck ? 4398 : trial ? 4397 : test ? 4388 : 4387;
const origin = "http://127.0.0.1:" + port;
async function available(port) {
  const probe = createServer();
  try {
    probe.listen(port, "127.0.0.1");
    await once(probe, "listening");
    return true;
  } catch {
    return false;
  } finally {
    if (probe.listening) probe.close();
  }
}
function secret(name) {
  const file = resolve(home, name);
  if (!existsSync(file)) {
    if (existsSync(resolve(data, "PG_VERSION")) && name !== "runtime-key" && name !== "worker-key")
      throw Error("Existing workspace is missing " + name + ". Check your backup.");
    writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx" });
  }
  if (trial) requirePrivate(file);
  const value = readFileSync(file, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(value)) throw Error("Invalid workspace key: " + name);
  return value;
}
const password = secret("db-key");
const runtime = secret("runtime-key");
const worker = trial && !statementJob && !phoneJob ? secret("worker-key") : "";
const db = "@127.0.0.1:" + pgPort + "/postgres";
const requestedModel = process.env.OLLAMA_MODEL;
const portableModel = (requestedModel ? [requestedModel] : ["qwen3.5:9b", "qwen3:4b-instruct"]).find(
  (tag) => {
    const parts = /^([a-z0-9_.-]+)(?::([a-z0-9_.-]+))?$/i.exec(tag);
    return (
      parts &&
      existsSync(
        resolve(home, "ollama/models/manifests/registry.ollama.ai/library", parts[1], parts[2] ?? "latest"),
      )
    );
  },
);
const portable =
  !test &&
  !trial &&
  process.env.FIN_AI !== "off" &&
  !!portableModel &&
  existsSync(".fin-local/ollama/ollama");
const env = {
  ...Object.fromEntries(
    Object.entries(trial ? trialEnv() : process.env).filter(
      ([key]) =>
        !/^(PG|SUPABASE_|PLAID_|QUEUE_DATABASE_URL|FIN_BANK_SYNC|FIN_PROCESS_ROLE|FIN_MEMBER_IDS|FIN_AI_BUDGET_CENTS|FIN_LOCAL_|FIN_TRIAL_|VITE_|SENTRY_|OPENAI_|OLLAMA_)/.test(
          key,
        ),
    ),
  ),
  CHECKPOINT_DISABLE: "1",
  PRISMA_HIDE_UPDATE_MESSAGE: "1",
  NODE_ENV: test ? "test" : "development",
  FIN_LOCAL_DIR: home,
  FIN_LOCAL_TEST_BUILD: String(test && build),
  PORT: String(port),
  RATE_LIMIT_LIMIT: "600",
  TRUST_PROXY: "0",
  DATABASE_URL: "postgresql://app_runtime:" + runtime + db,
  DIRECT_URL: "postgresql://fin_owner:" + password + db,
  ENCRYPTION_KEY: statementJob ? "" : Buffer.from(secret("encryption-key"), "hex").toString("base64"),
  PLAID_WEBHOOK_URL: "",
  PLAID_ENV: "sandbox",
  SUPABASE_SECRET_KEY: "",
  SUPABASE_PUBLISHABLE_KEY: "",
  SENTRY_DSN: "",
  CORS_ORIGINS: "",
  SUPABASE_URL: "",
  PLAID_CLIENT_ID: "",
  PLAID_SECRET: "",
  OLLAMA_MODEL:
    test || trial || process.env.FIN_AI === "off" ? "" : requestedModel || (portable ? portableModel : ""),
  OLLAMA_PORT: portable ? "11731" : "11434",
};
const subprocessEnv = trial ? trialEnv() : env;
const run = (bin, args, opts = {}) =>
  execFileSync(bin, args, {
    stdio: trial && !trialCheck ? "ignore" : "inherit",
    env: subprocessEnv,
    ...opts,
  });
const sql = (input) =>
  run(
    "psql",
    [
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "fin_owner",
      "-h",
      "127.0.0.1",
      "-p",
      String(pgPort),
      "-d",
      "postgres",
    ],
    {
      env: { ...subprocessEnv, PGPASSWORD: password },
      input,
      stdio: trial ? ["pipe", "ignore", "ignore"] : ["pipe", "inherit", "inherit"],
    },
  );
// Before adopting an interrupted local process, authenticate it and check
// the real data directory, listener and existing clients. Never stop by PID.
function verifyCluster(reusing) {
  const result = run(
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
      String(pgPort),
      "-d",
      "postgres",
      "-c",
      `SELECT json_build_object('dir',current_setting('data_directory'),'listen',current_setting('listen_addresses'),
    'private',current_setting('unix_socket_directories')='' AND current_setting('password_encryption')='scram-sha-256'
      AND NOT EXISTS(SELECT FROM pg_hba_file_rules WHERE error IS NOT NULL OR auth_method IS NULL
        OR auth_method NOT IN ('scram-sha-256','reject'))
      AND current_setting('log_statement')='none' AND current_setting('log_min_error_statement')='panic'
      AND current_setting('log_parameter_max_length_on_error')='0' AND current_setting('log_duration')='off'
      AND current_setting('log_min_duration_statement')='-1' AND current_setting('log_min_duration_sample')='-1',
    'port',inet_server_port(),'active',EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()))`,
    ],
    {
      env: { ...subprocessEnv, PGPASSWORD: password, PGCONNECT_TIMEOUT: "3" },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const db = JSON.parse(result.toString());
  if (realpathSync(db.dir) !== realpathSync(data) || db.port !== pgPort || db.listen !== "127.0.0.1")
    throw Error("Unexpected local database. Refusing to continue.");
  if (trial && !db.private)
    throw Error("Trial database authentication or logging settings are unsafe. Refusing to continue.");
  if (reusing && db.active)
    throw Error("The local database has another connected client. Close it before restarting Fin.");
}
let ready = false;
let privateModel = false;
let trialStep = "Ready for private sign-in";
const steps = new Map([
  ["link-ready", "Production Link created"],
  ["link-unavailable", "Check Production access and keys"],
  ["selection-missing", "No confirmed account list. No token requested."],
  ["selection-mismatch", "Account selection could not be verified. No token requested."],
  ["connected", "Selection linked"],
  ["selecting", "Opened Plaid to manage accounts"],
  ["unchanged", "Plaid returned the same accounts. No changes made."],
  ["selection-updated", "Account selection updated"],
  ["refresh", "Refresh requested"],
  ["waiting", "Waiting for history"],
  ["synced", "Transaction sync complete"],
  ["investments-synced", "Investment sync complete"],
  ["incomplete", "History incomplete"],
  ["needs-review", "Review the connection in Fin"],
  ["disconnected", "Disconnected and removed"],
]);
let pgStarted = false,
  api,
  codes,
  ollama,
  listener,
  stopRequest;
let idleShutdown = false;
// Only the disposable --trial-check launcher uses an accelerated grace period.
// This also covers an unattended Production key prompt or sign-in screen.
const vaultTimer = trial
  ? watchTrialIdle(
      () => {
        idleShutdown = true;
        codes?.close();
        console.log("\nFin · Inactive workspace. Stopping Fin and ejecting the trial volume…");
        if (!api) process.exit(0);
        api.kill();
      },
      trialCheck ? 300 : undefined,
    )
  : undefined;
function stopDatabase() {
  if (!pgStarted) return;
  run("pg_ctl", ["-D", data, "-w", "-m", "fast", "stop"]);
  pgStarted = false;
}
function shutdown() {
  stopMonitoring?.();
  stopMonitoring = undefined;
  vaultTimer?.close();
  codes?.close();
  codes = undefined;
  if (api?.exitCode === null) api.kill();
  if (ollama?.exitCode === null) ollama.kill();
  if (listener?.listening) listener.close();
  stopDatabase();
  if (transferCopy) {
    transferCopy.close();
    transferCopy = undefined;
  }
  const ejected = vault?.close();
  stopRequest?.end(
    ejected === false ? "Fin stopped. The trial volume is still mounted. Check Terminal." : "Fin stopped.",
  );
  stopRequest = undefined;
}
process.once("SIGINT", () => {
  api?.kill();
  if (!api) process.exit(130);
});
process.once("SIGHUP", () => {
  api?.kill();
  if (!api) process.exit(129);
});
process.once("SIGTERM", () => {
  api?.kill();
  if (!api) process.exit(143);
});
process.prependListener("exit", shutdown);
try {
  if (spawnSync("pg_ctl", ["--version"]).status !== 0)
    throw Error("Install PostgreSQL 14+ and put its bin directory on PATH.");
  if (!test && !trialCheck) {
    const stale = lstatSync(socketPath, { throwIfNoEntry: false });
    if (stale?.isSocket()) {
      const active = await control("status");
      if (active) throw Error(active);
      if (lstatSync(socketPath, { throwIfNoEntry: false })?.ino === stale.ino) rmSync(socketPath);
    }
    listener = createServer((client) => {
      client.on("error", () => {});
      client.setTimeout(30000, () => client.destroy());
      client.once("data", (request) => {
        if (
          trial &&
          ready &&
          !stopRequest &&
          ["history-apply\n", "history-preview\n"].includes(request.toString())
        ) {
          forwardHistory(client, api, request.toString() === "history-apply\n" ? "apply" : "preview");
        } else if (request.toString() === "stop\n" && !stopRequest) {
          stopRequest = client;
          if (api) api.kill();
          else process.exit(0);
        } else if (request.toString() === "details\n" && ready) {
          client.end(
            "Fin is running at " +
              origin +
              mode +
              "\nPostgreSQL " +
              databaseVersion(home) +
              " · " +
              (privateModel
                ? "Qwen 3.5 9B on this Mac · on demand"
                : env.OLLAMA_MODEL
                  ? "Configured local model " + env.OLLAMA_MODEL
                  : "Built-in analysis") +
              (trial
                ? "\n" +
                  trialStep +
                  "\nIdle shutdown in about " +
                  Math.ceil(vaultTimer.remaining() / 60_000) +
                  " min without a new sign-in or activity.\n" +
                  dependencyStatus +
                  "\nUse pnpm local:trial:stop to stop the trial."
                : "\nUse pnpm local:stop to stop this checkout."),
          );
        } else
          client.end(
            ready
              ? "Fin is already running at " + origin + mode + " · pnpm local:stop to stop it."
              : "Fin is starting at " + origin + mode + ".",
          );
      });
    });
    listener.listen(socketPath);
    await once(listener, "listening");
  }
  if (phoneJob) {
    // Older vaults may predate the latest row policies and report columns.
    // Start a complete, private, disposable clone inside the encrypted volume.
    // The source must be stopped. Never migrate the user's database.
    if (activeCluster() || existsSync(resolve(data, "postmaster.pid")))
      throw Error("Close the existing Fin workspace first.");
    const { cloneTrial } = await import("./ios-transfer.mjs");
    transferCopy = cloneTrial(home);
    data = transferCopy.path;
  }
  if (!stop && !upgrade && !phoneJob && !(await available(port)))
    throw Error(
      "Port " + port + " is in use. Close the other server or run pnpm local:stop in its checkout.",
    );
  if (activeCluster()) {
    verifyCluster(true);
    pgStarted = true;
    if (stop) {
      shutdown();
      console.log("Stopped the idle local Fin database.");
      process.exit(0);
    }
    console.log("Resuming verified local Fin database.");
  } else if (stop) {
    console.log("Fin is stopped.");
    process.exit(0);
  }
  if (build && !statementJob && !phoneJob) {
    if (trial) console.log("Building the private app and checking the database…");
    run("pnpm", ["api:build"], trial ? { env: trialEnv(), stdio: "ignore" } : {});
    // A running local workspace can continue serving its original hashed chunks.
    run(
      "pnpm",
      [
        "--filter",
        "@fin/web",
        "build",
        "--outDir",
        test || trial ? resolve(home, "dist-local") : "dist-local",
      ],
      {
        ...(trial ? { stdio: "ignore" } : {}),
        env: {
          ...(trial ? trialEnv() : process.env),
          VITE_FIN_LOCAL: "true",
          VITE_API_BASE_URL: "/api",
          VITE_SUPABASE_URL: "",
          VITE_SUPABASE_PUBLISHABLE_KEY: "",
        },
      },
    );
  }
  if (!existsSync(resolve(data, "PG_VERSION"))) {
    run("initdb", [
      "-D",
      data,
      "--encoding=UTF8",
      "--locale=C",
      "-U",
      "fin_owner",
      "--auth=scram-sha-256",
      "--pwfile=" + resolve(home, "db-key"),
    ]);
  }
  if (!pgStarted) {
    run("pg_ctl", [
      "-D",
      data,
      "-l",
      resolve(home, "pg.log"),
      "-w",
      "-o",
      "-h 127.0.0.1 -p " +
        pgPort +
        " -c unix_socket_directories=''" +
        (trial
          ? " -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0 -c log_statement=none -c log_error_verbosity=terse" +
            " -c log_min_duration_statement=-1 -c log_min_duration_sample=-1 -c log_duration=off -c log_parameter_max_length=0"
          : ""),
      "start",
    ]);
    pgStarted = true;
    verifyCluster(false);
  }
  if (phoneJob) {
    try {
      await phoneJob({home, url:env.DATABASE_URL, encryptionKey:env.ENCRYPTION_KEY, clone:transferCopy, direct:env.DIRECT_URL});
    } catch {
      console.error("Transfer stopped. See the last checkpoint above. Your Mac data is unchanged.");
      process.exitCode = 1;
    }
    shutdown();
    process.exit(process.exitCode ?? 0);
  }
  if (statementJob) {
    const result = spawnSync(process.execPath, ["apps/api/dist/local/statement-import.js"], {
      env: { ...trialEnv(), FIN_LOCAL_TRIAL: "guided", FIN_PROCESS_ROLE: "api" },
      input: JSON.stringify({
        url: env.DATABASE_URL,
        batch: statementJob.batch,
        options: statementJob.options,
      }),
      stdio: ["pipe", "pipe", "ignore"],
      encoding: "utf8",
      timeout: 60000,
    });
    if (result.status !== 0)
      throw Error("Could not verify the statement import. Run a preview to check saved counts.");
    const counts = JSON.parse(result.stdout);
    console.log(JSON.stringify(counts, null, 2));
    if (statementJob.receipt)
      writeFileSync(statementJob.receipt, JSON.stringify(counts), { mode: 0o600, flag: "wx", flush: true });
    shutdown();
    process.exit(process.exitCode ?? 0);
  }
  if (upgrade) {
    verifyCluster(true);
    try {
      upgradeDatabase(home, pgPort, stopDatabase);
    } catch {
      // pg_restore diagnostics can contain private table contents.
      throw Error("Upgrade did not finish. Check docs/SECURITY.md and the local backup before retrying.");
    }
    process.exit(0);
  }
  // Activate the same restricted app_runtime policies used in hosted deployments.
  sql("CREATE SCHEMA IF NOT EXISTS auth; REVOKE CREATE ON SCHEMA public FROM PUBLIC;");
  run(
    "pnpm",
    ["--filter", "@fin/api", "prisma:deploy"],
    trial
      ? {
          env: { ...trialEnv(), DATABASE_URL: env.DATABASE_URL, DIRECT_URL: env.DIRECT_URL },
        }
      : {},
  );
  if (test) {
    run("pnpm", [
      "--filter",
      "@fin/api",
      "exec",
      "prisma",
      "migrate",
      "diff",
      "--from-schema-datasource",
      "prisma/schema.prisma",
      "--to-schema-datamodel",
      "prisma/schema.prisma",
      "--exit-code",
    ]);
  }
  if (!/^[a-f0-9]{64}$/.test(runtime)) throw Error("Invalid local runtime key");
  sql("ALTER ROLE app_runtime PASSWORD '" + runtime + "';");
  const verifier = lstatSync(resolve(home, "personal.scrypt"), {
    throwIfNoEntry: false,
  });
  if (verifier && (!verifier.isFile() || verifier.uid !== process.getuid() || verifier.mode & 0o077))
    throw Error("The workspace password file must be a private file owned by your OS user.");
  if (!verifier && !trial) {
    // Losing a password file must never turn an existing personal database
    // into a first-run workspace accepting a replacement password.
    sql(
      "DO $$ BEGIN IF EXISTS(SELECT FROM profiles WHERE id IN ('5fd7f996-89dc-4b19-a62e-3d06bc725bd0','23407eaa-0820-48c0-9d00-b1e7ce5d3de9')) THEN RAISE EXCEPTION 'Missing personal password file. Check docs/SECURITY.md and your backups.'; END IF; END $$;",
    );
  }
  if (trial) {
    // Even the local worker runs without owner access. These constraints
    // apply to the private trial cluster only, never to regular migrations.
    sql(readFileSync("scripts/hosted-roles.sql", "utf8"));
    sql(`BEGIN;
      ALTER ROLE fin_worker PASSWORD '${worker}';
      ALTER ROLE fin_dispatch NOLOGIN;
      REVOKE ALL ON DATABASE postgres FROM PUBLIC;
      GRANT CONNECT ON DATABASE postgres TO app_runtime,fin_worker;
      REVOKE ALL ON SCHEMA fin_jobs FROM fin_worker;
      REVOKE ALL ON SCHEMA fin_private FROM app_runtime;
      CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION fin_worker;
      DROP INDEX IF EXISTS public.one_trial_item,public.one_trial_account,public.trial_selected_accounts;
      CREATE UNIQUE INDEX IF NOT EXISTS trial_institution ON public.plaid_items
        (user_id,institution_id) NULLS NOT DISTINCT WHERE source='plaid';
      REVOKE ALL ON public.liabilities,public.recurring_streams FROM fin_worker;
      REVOKE INSERT,UPDATE ON public.accounts FROM fin_worker;
      GRANT UPDATE(official_name,current_balance,available_balance,currency,updated_at) ON public.accounts TO fin_worker;
      REVOKE UPDATE ON public.plaid_items FROM fin_worker;
      GRANT UPDATE(sync_progress,investment_sync_version,transactions_cursor,last_synced_at,status) ON public.plaid_items TO fin_worker;
      DO $$ BEGIN
        IF EXISTS (SELECT FROM pg_roles r WHERE rolname IN ('app_runtime','fin_worker')
           AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication
             OR EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid)
             OR has_database_privilege(r.oid,current_database(),'CREATE,TEMPORARY')
             OR has_schema_privilege(r.oid,'public','CREATE')
             OR has_schema_privilege(r.oid,'fin_private','USAGE,CREATE')
             OR has_schema_privilege(r.oid,'fin_jobs','USAGE,CREATE')))
           OR has_schema_privilege('app_runtime','pgboss','USAGE,CREATE')
           OR has_any_column_privilege('fin_worker','public.accounts','INSERT')
           OR has_column_privilege('fin_worker','public.accounts','plaid_account_id','UPDATE')
           OR has_column_privilege('fin_worker','public.plaid_items','access_token_ciphertext','UPDATE')
           OR has_any_column_privilege('fin_worker','public.liabilities','SELECT')
           OR has_any_column_privilege('fin_worker','public.recurring_streams','SELECT')
        THEN RAISE EXCEPTION 'Unsafe trial permissions'; END IF;
      END $$;
      COMMIT;`);
  } else run(process.execPath, ["apps/api/dist/local/seed.js"]);
  function disableModel() {
    env.OLLAMA_MODEL = "";
    if (api?.connected) api.send("disable-local-model", () => {});
    if (!api || api.exitCode === null) console.warn("Ollama unavailable. Using built-in analysis.");
  }
  if (portable && !(await available(11731))) {
    disableModel();
  } else if (portable) {
    const dir = resolve(".fin-local/ollama");
    ollama = spawn(resolve(dir, "ollama"), ["serve"], {
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        OLLAMA_HOST: "127.0.0.1:11731",
        OLLAMA_NO_CLOUD: "1",
        // Financial prompts and ranked findings should not become disk checkpoints.
        OLLAMA_KV_CACHE_DISK_SIZE: "0",
        OLLAMA_KV_CACHE_POLICY: "lean",
        OLLAMA_MAX_LOADED_MODELS: "1",
        OLLAMA_NUM_PARALLEL: "1",
        OLLAMA_CONTEXT_LENGTH: "8192",
        OLLAMA_MODELS: resolve(dir, "models"),
      },
      stdio: "ignore",
    });
    ollama.once("error", disableModel);
    ollama.once("exit", disableModel);
  }
  // Only the API gets the Plaid keys. Never send them to frontend builds,
  // the database server, Ollama or subprocesses in the verification suite.
  vaultTimer?.check();
  const launch = trial ? await trialCredentials(trialCheck, home) : undefined;
  vaultTimer?.check();
  if (trial && !launch) process.exit(0);
  const apiEnv = trial
    ? {
        ...trialEnv(),
        FIN_AI: "off",
        NODE_ENV: "development",
        FIN_LOCAL_DIR: home,
        FIN_LOCAL_TRIAL: "guided",
        FIN_LOCAL_PLAID: "production",
        FIN_TRIAL_USER_ID: vault.userId,
        PORT: String(port),
        RATE_LIMIT_LIMIT: "600",
      }
    : credentials
      ? { ...env, ...credentials, FIN_LOCAL_PLAID: credentials.PLAID_ENV }
      : env;
  api = spawn(
    process.execPath,
    [
      ...(test ? ["--require", "./tests/openai-fixture.cjs"] : []),
      trial ? "apps/api/dist/local/launch-trial.js" : "apps/api/dist/main.js",
    ],
    {
      env: apiEnv,
      stdio: trial
        ? ["pipe", "ignore", trialCheck ? "inherit" : "ignore", "ipc"]
        : ["inherit", "inherit", "inherit", "ipc"],
    },
  );
  if (trial) {
    api.stdin.on("error", () => {});
    api.stdin.end(
      JSON.stringify({
        ...launch.credentials,
        DATABASE_URL: env.DATABASE_URL,
        DIRECT_URL: "postgresql://fin_worker:" + worker + db,
        ENCRYPTION_KEY: env.ENCRYPTION_KEY,
      }),
    );
    launch.credentials = undefined;
  }
  let bound = false;
  api.on("message", (message) => {
    if (trial && message?.trialLockAt !== undefined) vaultTimer.check(message);
    if (trial && message === "fin-trial-model-available") privateModel = true;
    if (trial && steps.has(message?.trial)) {
      trialStep = steps.get(message.trial);
      codes?.clear();
      console.log("Fin · " + trialStep);
    }
    if (message === "fin-local-listening") bound = true;
  });
  const closed = once(api, "exit");
  for (let i = 0; i < 120; i++) {
    if (api.exitCode !== null || api.signalCode !== null) throw Error("API exited during startup");
    if (
      bound &&
      (await fetch(origin + "/api/health/ready", {
        redirect: "error",
        signal: AbortSignal.timeout(2000),
      })
        .then((r) => r.ok)
        .catch(() => false))
    ) {
      ready = true;
      break;
    }
    await delay(250);
  }
  if (!ready) throw Error("The database or API failed the readiness check.");
  if (trialCheck) {
    // Exercise the same control channel in an independent, owner-only socket.
    const checkSocket = resolve(tmpdir(), "fin-" + randomBytes(8).toString("hex") + ".sock");
    const checkServer = createServer((client) => {
      client.on("error", () => {});
      client.once("data", (request) =>
        forwardHistory(client, api, request.toString() === "history-apply\n" ? "apply" : "preview"),
      );
    });
    checkServer.listen(checkSocket);
    await once(checkServer, "listening");
    if ((await requestHistory(checkSocket, true)).state !== "locked")
      throw Error("Locked trial accepted a history request.");
    const deadlines = [];
    api.on("message", (message) => {
      if (message?.trialLockAt !== undefined) deadlines.push(message.trialLockAt);
    });
    const state = await (await fetch(origin + "/api/local/status", { redirect: "error" })).json();
    if (state.localTrial !== "guided" || !state.initialized || state.localPlaid !== "production")
      throw Error("Trial restrictions were not active.");
    const unlock = (password) =>
      fetch(origin + "/api/local/session", {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ workspace: "personal", password }),
      });
    const session = await unlock(launch.code);
    if (!session.ok) throw Error("Trial sign-in check failed.");
    const { token } = await session.json();
    for (const apply of [false, true]) {
      const result = await requestHistory(checkSocket, apply);
      if (result.state !== (apply ? "applied" : "preview") || result.connections !== 0)
        throw Error("Empty history check failed.");
    }
    checkServer.close();
    console.log("Verified locked and unlocked trial history script with no bank connections.");
    const response = await fetch(origin + "/api/items", {
      redirect: "error",
      headers: { authorization: "Bearer " + token },
    });
    if (!response.ok || JSON.stringify(await response.json()) !== "[]")
      throw Error("Expected an empty trial database.");
    if ((await unlock(launch.code)).status !== 401) throw Error("Trial code was reusable.");
    const renewed = await unlock(await replaceCode(api));
    if (!renewed.ok) throw Error("Trial code rotation failed.");
    const oldSession = await fetch(origin + "/api/items", {
      redirect: "error",
      headers: { authorization: "Bearer " + token },
    });
    if (oldSession.status !== 401) throw Error("Previous trial session remained valid.");
    console.log(
      "Trial ready. Verified isolated storage, restricted roles, worker, sign-in and empty accounts. No Plaid API call.",
    );
    const authorization = "Bearer " + (await renewed.json()).token;
    for (const action of ["activity", "lock"]) {
      const result = await fetch(origin + "/api/local/" + action, {
        method: "POST",
        redirect: "error",
        headers: { origin, authorization },
      });
      if (!result.ok) throw Error("Trial activity or lock check failed.");
    }
    await Promise.race([closed, delay(10_000, undefined, { ref: false })]);
    // Sign in, replace the session, report activity, then lock. The two
    // account list reads above must never count as human activity.
    if (
      deadlines.length !== 5 ||
      !Number.isSafeInteger(deadlines[0]) ||
      deadlines[1] !== null ||
      !Number.isSafeInteger(deadlines[2]) ||
      !Number.isSafeInteger(deadlines[3]) ||
      deadlines[3] < deadlines[2] ||
      deadlines[4] !== null
    )
      throw Error("Unexpected trial activity signals.");
    if (!idleShutdown || (api.exitCode === null && api.signalCode === null))
      throw Error("The locked trial did not shut down.");
    console.log("Verified automatic trial shutdown after browser lock.");
  } else if (trial) {
    stopMonitoring = monitorDependencies(dependencies, reportDependencies);
    console.log("\nFin · Plaid Production trial · " + origin + "/sign-in");
    console.log("Choose investments or bank accounts and cards in Fin, then select your accounts in Plaid.");
    console.log("Disconnect in Settings to revoke access. Ctrl+C stops the app and ejects the volume.");
    console.log(
      "Fin stops after 5 minutes locked or 15 minutes without signing in. Return alone won’t extend it.",
    );
    codes = watchTrialCodes(api, launch.code);
    launch.code = undefined;
    spawnSync("/usr/bin/open", [origin + "/sign-in"], { env: trialEnv(), stdio: "ignore" });
  } else announce("Fin is on " + origin + mode + " · pnpm local:stop to stop it.");
  if (hostedTest) api.kill();
  else if (test) {
    const suite = spawn("pnpm", ["exec", "playwright", "test"], {
      stdio: "inherit",
      env: { ...process.env, FIN_TEST_ORIGIN: origin },
    });
    process.exitCode = (await once(suite, "exit"))[0] ?? 1;
    if (!process.exitCode) {
      run(process.execPath, ["tests/hosted-contracts.mjs"]);
      const saved = backup(home, pgPort);
      recover(saved.path, saved.key, resolve(home, "recovered"));
      if (
        readFileSync(resolve(home, "recovered/personal.scrypt"), "utf8") !==
        readFileSync(resolve(home, "personal.scrypt"), "utf8")
      )
        throw Error("Incorrect recovered password file");
      console.log("Encrypted backup restored into a fresh, isolated database.");
    }
    api.kill();
  }
  const [code] = await closed;
  vaultTimer?.close();
  if (trialBrowser && !code)
    run(process.execPath, ["tests/plaid-trial-browser.mjs"], {
      env: { ...apiEnv, NODE_ENV: "test" },
    });
  if (!test && code) process.exitCode = code;
  if (test && !process.exitCode) {
    if (!hostedTest) run(process.execPath, ["tests/connected-browser.mjs"]);
    run(process.execPath, ["tests/hosted-browser.mjs"]);
    run(process.execPath, ["tests/supabase-roles.mjs"]);
  }
} finally {
  shutdown();
  if (test) rmSync(home, { recursive: true, force: true });
}
