import { privateBin, selectPostgres, databaseVersion } from "./private-postgres.mjs";
// Local-only recovery. No URL overrides, no SQL from unauthenticated files.
// Only the application schema is backed up. pg-boss recreates its own tables.
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  existsSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  lstatSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { resolve, dirname, delimiter, basename } from "node:path";
import { fileURLToPath } from "node:url";

const magic = Buffer.from("FIN-BACKUP-1\n");
const randomKey = () => randomBytes(32).toString("hex");
const secret = (path) => {
  const value = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(value)) throw new Error("Invalid key file");
  return value;
};
function run(program, args, password, input) {
  // Eliminate inherited PG* variables including PGHOSTADDR and PGSERVICE.
  return execFileSync(program, args, {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, LC_ALL: "C", PGPASSWORD: password },
    input,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
}
const connection = (port) => [
  "-w",
  "-U",
  "fin_owner",
  "-h",
  "127.0.0.1",
  "-p",
  String(port),
  "-d",
  "postgres",
];
const exclusive = { flag: "wx", mode: 0o600 };

export function backup(home, port = 55439) {
  const password = secret(resolve(home, "db-key"));
  const dest = resolve(home, "backups");
  mkdirSync(dest, { recursive: true, mode: 0o700 });
  const info = lstatSync(dest);
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error("Backups require a private .fin-local/backups directory.");
  const key = resolve(home, "backup-key");
  if (!existsSync(key)) writeFileSync(key, randomKey(), exclusive);
  const saltFile = resolve(home, "personal.scrypt");
  const passwordHash = existsSync(saltFile) ? readFileSync(saltFile, "utf8") : null;
  const metadata = Buffer.from(
    JSON.stringify({ passwordHash, encryptionKey: secret(resolve(home, "encryption-key")) }) + "\n",
  );
  const archive = run("pg_dump", [...connection(port), "-Fc", "--schema=public"], password);
  if (passwordHash !== (existsSync(saltFile) ? readFileSync(saltFile, "utf8") : null))
    throw Error("Workspace password changed during backup. Run backup again.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(secret(key), "hex"), iv);
  cipher.setAAD(magic);
  const data = Buffer.concat([
    magic,
    iv,
    cipher.update(metadata),
    cipher.update(archive),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const path = resolve(dest, "fin-" + new Date().toISOString().replaceAll(":", "-") + ".finbackup");
  writeFileSync(path, data, { ...exclusive, flush: true });
  return { path, key };
}

function unseal(path, key) {
  const data = readFileSync(path);
  if (!data.subarray(0, magic.length).equals(magic)) throw Error("Unsupported backup format.");
  const offset = magic.length;
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(secret(key), "hex"),
    data.subarray(offset, offset + 12),
  );
  decipher.setAAD(magic);
  decipher.setAuthTag(data.subarray(-16));
  const bytes = Buffer.concat([decipher.update(data.subarray(offset + 12, -16)), decipher.final()]);
  const end = bytes.indexOf(10);
  const metadata = JSON.parse(bytes.subarray(0, end).toString("utf8"));
  if (
    !/^[0-9a-f]{64}$/.test(metadata.encryptionKey) ||
    (metadata.passwordHash !== null && !/^(?:v2\.)?[a-f0-9]{32}\.[a-f0-9]{128}$/.test(metadata.passwordHash))
  )
    throw Error("Invalid backup metadata.");
  return { archive: bytes.subarray(end + 1), ...metadata };
}

export function recover(path, key, target, verifyOnly = false, upgrade = undefined) {
  if (existsSync(target) && !verifyOnly)
    throw Error("A local workspace already exists. Use a fresh checkout to restore.");
  const { archive, passwordHash, encryptionKey } = unseal(path, key);
  const staging = mkdtempSync(resolve(dirname(target), ".fin-recovery-"));
  const data = resolve(staging, "postgres");
  const password = upgrade?.password ?? randomKey();
  const port = 55441;
  const sql = (statement) =>
    run("psql", [...connection(port), "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], password, statement)
      .toString("utf8")
      .trim();
  let started = false;
  try {
    writeFileSync(resolve(staging, "db-key"), password, exclusive);
    writeFileSync(resolve(staging, "encryption-key"), encryptionKey, exclusive);
    writeFileSync(resolve(staging, "backup-key"), secret(key), exclusive);
    if (passwordHash) writeFileSync(resolve(staging, "personal.scrypt"), passwordHash, exclusive);
    run("initdb", [
      "-D",
      data,
      "--encoding=UTF8",
      "--locale=C",
      "-U",
      "fin_owner",
      "--auth=scram-sha-256",
      "--pwfile=" + resolve(staging, "db-key"),
    ]);
    run("pg_ctl", [
      "-D",
      data,
      "-w",
      "-l",
      resolve(staging, "pg.log"),
      "-o",
      "-h 127.0.0.1 -p " + port + " -c unix_socket_directories=''",
      "start",
    ]);
    started = true;
    try {
      // All restore operations occur in this newly initialized cluster.
      if (realpathSync(sql("SHOW data_directory;")) !== realpathSync(data))
        throw Error("Unexpected recovery database");
      sql(
        "CREATE SCHEMA auth; CREATE ROLE app_runtime WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;",
      );
      run(
        "pg_restore",
        [
          ...connection(port),
          "--single-transaction",
          "--exit-on-error",
          "--no-owner",
          "--clean",
          "--if-exists",
        ],
        password,
        archive,
      );
      const valid = sql(
        `SELECT EXISTS (SELECT FROM _prisma_migrations WHERE finished_at IS NOT NULL)
        AND (SELECT count(*)=CASE
               WHEN EXISTS (SELECT FROM _prisma_migrations
                 WHERE migration_name='20261222000000_recurring_corrections' AND finished_at IS NOT NULL) THEN 17
               WHEN to_regclass('public.merchant_rules') IS NULL THEN 15 ELSE 16 END
             FROM pg_class WHERE relnamespace='public'::regnamespace AND relforcerowsecurity)
        AND NOT EXISTS(SELECT FROM plaid_items WHERE source='plaid' AND (
          user_id NOT IN ('5fd7f996-89dc-4b19-a62e-3d06bc725bd0','23407eaa-0820-48c0-9d00-b1e7ce5d3de9')
          OR access_token_ciphertext !~ '^[a-zA-Z0-9+/]{16}[.][a-zA-Z0-9+/]{22}==[.][a-zA-Z0-9+/]+=*$'
        ));`,
      );
      if (valid !== "t") throw Error("Recovered schema failed its integrity checks.");
      if (upgrade && fingerprint(sql) !== upgrade.digest) throw Error("Recovered tables did not match.");
      if (
        !passwordHash &&
        sql(
          "SELECT EXISTS(SELECT FROM profiles WHERE id IN ('5fd7f996-89dc-4b19-a62e-3d06bc725bd0','23407eaa-0820-48c0-9d00-b1e7ce5d3de9'));",
        ) === "t"
      )
        throw Error("Missing password record.");
      sql("REVOKE CREATE ON SCHEMA public FROM PUBLIC; SET ROLE app_runtime;");
      if (sql("SET ROLE app_runtime; SELECT count(*) FROM accounts;") !== "0")
        throw Error("Recovered permissions failed verification.");
    } finally {
      run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
      started = false;
    }
    if (!verifyOnly) {
      if (existsSync(target)) throw Error("A local workspace already exists.");
      renameSync(staging, target);
    }
  } finally {
    if (!started) rmSync(staging, { recursive: true, force: true });
  }
}

// Only advertise an archive after it has been restored and checked. Keep
// recovery material out of the marker and keep the previous marker on error.
function verifiedBackup(home, port) {
  const saved = backup(home, port);
  recover(saved.path, saved.key, home, true);
  const file = lstatSync(saved.path);
  const marker = resolve(home, "verified-backup.json");
  const temp = marker + "." + randomBytes(16).toString("hex");
  try {
    writeFileSync(
      temp,
      JSON.stringify({
        filename: basename(saved.path),
        bytes: file.size,
        modified: file.mtimeMs,
        verifiedAt: new Date().toISOString(),
      }),
      { ...exclusive, flush: true },
    );
    renameSync(temp, marker);
  } finally {
    rmSync(temp, { force: true });
  }
  return saved;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const home = fileURLToPath(new URL("../.fin-local", import.meta.url));
  selectPostgres(home);
  const [cmd, archive, key] = process.argv.slice(2);
  try {
    if (cmd === "backup-test") {
      const scratch = process.env.FIN_LOCAL_DIR;
      if (process.env.NODE_ENV !== "test" || !scratch || !/\/fin-test-[a-zA-Z0-9]+$/.test(scratch))
        throw Error("Expected an isolated test workspace.");
      verifiedBackup(scratch, 55440);
    } else if (cmd === "backup") {
      const saved = verifiedBackup(home, 55439);
      console.log("Verified backup saved at " + saved.path);
      console.log("Keep a separate, protected copy of " + saved.key + " for recovery.");
    } else if ((cmd === "verify" || cmd === "restore") && archive && key) {
      recover(resolve(archive), resolve(key), home, cmd === "verify");
      console.log(
        cmd === "verify"
          ? "Backup restored successfully in an isolated test database."
          : "Workspace recovered. Run pnpm local.",
      );
    } else throw Error("Usage: pnpm local:backup or pnpm local:restore <archive> <key-file>");
  } catch (error) {
    // A failed pg_restore can include row data in its diagnostic text.
    console.error(
      error.status !== undefined
        ? "Database command failed. Check PostgreSQL versions, local server status, and availability of port 55441."
        : error.message,
    );
    process.exitCode = 1;
  }
}

// Compare every public application row independently of physical ordering.
// Only aggregate hashes leave PostgreSQL. The encrypted archive still has
// its own GCM authentication, independent of this migration equality test.
function fingerprint(sql) {
  const names = sql(
    "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename COLLATE \"C\";",
  ).split("\n");
  if (!names.length || names.some((name) => !/^[_a-z][a-z0-9_]*$/.test(name)))
    throw Error("Unexpected table name.");
  const perTable = names.map(
    (name) => `SELECT '${name}' AS relation,count(*) AS n,
      encode(sha256(convert_to(coalesce(string_agg(digest,'' ORDER BY digest COLLATE "C"),''),'UTF8')),'hex') AS fingerprint
      FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') digest FROM public."${name}" t) rows`,
  );
  return sql(
    `SET TIME ZONE 'UTC'; SET DateStyle = 'ISO, MDY'; SELECT * FROM (${perTable.join(" UNION ALL ")}) f ORDER BY relation COLLATE "C"`,
  );
}

/** Called only with the launcher's exclusive socket and a verified server.
 * Stop at the first error and leave the source cluster intact. */
export function upgradeDatabase(home, port, stopDatabase) {
  const password = secret(resolve(home, "db-key"));
  const old = databaseVersion(home);
  if (!["14", "15"].includes(old) || !existsSync(resolve(privateBin, "pg_ctl")))
    throw Error(
      "This upgrade requires a private PostgreSQL 16 installation and an existing version 14 or 15 workspace.",
    );
  const sql = (statement) =>
    run("psql", [...connection(port), "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], password, statement)
      .toString("utf8")
      .trim();
  const digest = fingerprint(sql);
  const saved = backup(home, port);
  if (fingerprint(sql) !== digest) throw Error("Records changed during backup.");
  stopDatabase();
  const originalPath = process.env.PATH;
  const stage = mkdtempSync(resolve(home, ".upgrade-"));
  const recovered = resolve(stage, "workspace");
  try {
    process.env.PATH = privateBin + delimiter + originalPath;
    recover(saved.path, saved.key, recovered, false, { digest, password });
    if (databaseVersion(recovered) !== "16") throw Error("Unexpected restored PostgreSQL version.");
  } finally {
    process.env.PATH = originalPath;
  }
  // Keep the old database in full. If interrupted between the two renames,
  // the sentinel prevents a fresh empty workspace from being initialized.
  const data = resolve(home, "postgres");
  const retained = resolve(home, "postgres-v" + old + "-" + Date.now());
  const marker = resolve(home, "upgrade-in-progress");
  writeFileSync(marker, JSON.stringify({ retained, recovered }), { ...exclusive, flush: true });
  try {
    renameSync(data, retained);
    try {
      renameSync(resolve(recovered, "postgres"), data);
    } catch (error) {
      renameSync(retained, data);
      throw error;
    }
  } finally {
    if (existsSync(resolve(data, "PG_VERSION"))) rmSync(marker);
  }
  rmSync(stage, { force: true, recursive: true });
  console.log("Verified every public table on PostgreSQL 16. Previous database retained at " + retained);
  console.log("Pre-upgrade archive saved at " + saved.path);
}
