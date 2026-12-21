// Credentials belong to the API process only. Keep this file out of web
// builds, ordinary local launches, pg_dump, diagnostic output and argv.
import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

const name = "plaid.env";
const fields = ["PLAID_ENV", "PLAID_CLIENT_ID", "PLAID_SECRET"];

export function validatePlaid(values) {
  if (!["sandbox", "production"].includes(values.PLAID_ENV)) throw Error("Choose sandbox or production.");
  for (const field of fields.slice(1))
    if (!/^[A-Za-z0-9_-]{12,256}$/.test(values[field] ?? ""))
      throw Error("Check " + field + " in Plaid Dashboard → Keys.");
  if (values.PLAID_CLIENT_ID === values.PLAID_SECRET)
    throw Error("The client ID and secret should be different.");
  return values;
}
export function readLocalPlaid(home, vault = false) {
  const path = resolve(home, vault ? ".env.local" : name);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile())
    throw Error("Run pnpm local:plaid first. No keys are needed for pnpm local:start.");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.uid !== process.getuid() ||
      info.mode & 0o077 ||
      info.size > 2048
    )
      throw Error("Use a private plaid.env file owned by your OS user (chmod 600).");
    const values = {};
    for (const line of readFileSync(fd, "utf8").trim().split(/\r?\n/)) {
      const [key, value, ...rest] = line.split("=");
      if (!fields.includes(key) || Object.hasOwn(values, key) || rest.length)
        throw Error("Invalid plaid.env field. Reconfigure with pnpm local:plaid.");
      values[key] = value;
    }
    if (vault && values.PLAID_ENV !== "production") throw Error("Expected private Production credentials.");
    return validatePlaid(values);
  } finally {
    closeSync(fd);
  }
}

export function saveLocalPlaid(home, values, vault = false) {
  validatePlaid(values);
  if (vault && values.PLAID_ENV !== "production") throw Error("Expected private Production credentials.");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const dir = lstatSync(home);
  if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077)
    throw Error("Use an owner-only .fin-local directory (chmod 700).");
  const path = resolve(home, vault ? ".env.local" : name);
  const temp = path + "." + randomUUID();
  try {
    writeFileSync(temp, fields.map((k) => k + "=" + values[k] + "\n").join(""), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function privateTerminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error("Use a private interactive terminal.");
  // The output sink disables readline echo (including during paste and redraw).
  return createInterface({
    input: process.stdin,
    output: new Writable({
      write(_chunk, _enc, cb) {
        cb();
      },
    }),
    terminal: true,
    historySize: 0,
  });
}

export async function privatePrompts(run) {
  const terminal = privateTerminal();
  // An idle trial can expire while a hidden key prompt is still open.
  const restoreTerminal = () => terminal.close();
  process.prependOnceListener("exit", restoreTerminal);
  terminal.once("SIGINT", () => {
    terminal.close();
    process.stdout.write("\nSetup canceled.\n");
    process.exit(130);
  });
  const ask = async (label) => {
    process.stdout.write(label + " ");
    const answer = (await terminal.question("")).trim();
    process.stdout.write("\n");
    return answer;
  };
  try {
    return await run(ask);
  } finally {
    process.off("exit", restoreTerminal);
    terminal.close();
  }
}

async function configure() {
  const home = fileURLToPath(new URL("../.fin-local", import.meta.url));
  await privatePrompts(async (ask) => {
    console.log("For a first real US account, use pnpm local:trial in a private Terminal.");
    console.log("Get the client ID and matching secret at https://dashboard.plaid.com/developers/keys");
    console.log("Input is hidden. The file is private to this OS account and excluded from Git and backups.");
    console.log(
      "Sandbox has separate records. Production can connect real accounts and may incur Plaid charges.",
    );
    const PLAID_ENV =
      (await ask("Environment [sandbox/production, default sandbox]")).toLowerCase() || "sandbox";
    if (!["sandbox", "production"].includes(PLAID_ENV)) throw Error("Choose sandbox or production.");
    const PLAID_CLIENT_ID = await ask("Plaid client ID");
    const PLAID_SECRET = await ask("Plaid " + PLAID_ENV + " secret");
    if (
      lstatSync(resolve(home, name), { throwIfNoEntry: false }) &&
      (await ask("Replace saved credentials? Type replace to continue.")) !== "replace"
    ) {
      console.log("Kept the previous settings.");
      return;
    }
    saveLocalPlaid(home, { PLAID_ENV, PLAID_CLIENT_ID, PLAID_SECRET });
    console.log("Saved " + PLAID_ENV + " settings in .fin-local/plaid.env. No connection was made.");
    console.log("Run pnpm local:stop then pnpm local:connected to use them.");
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  configure().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
