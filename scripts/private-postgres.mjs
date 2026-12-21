// Prefer our optional, version-pinned local toolchain only for a new cluster
// or a matching major version. Never point a new server at an old data dir.
import { existsSync, readFileSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const privateBin = fileURLToPath(new URL("../.fin-tools/pgsql-16.16/bin", import.meta.url));
export function databaseVersion(home) {
  const version = resolve(home, "postgres", "PG_VERSION");
  return existsSync(version) ? readFileSync(version, "utf8").trim() : undefined;
}
export function selectPostgres(home) {
  const major = databaseVersion(home);
  if ((!major || major === "16") && existsSync(resolve(privateBin, "pg_ctl")))
    process.env.PATH = privateBin + delimiter + process.env.PATH;
}
