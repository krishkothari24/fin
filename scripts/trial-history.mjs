// Fixed, low-volume commands over the launcher's owner-only Unix socket.
// No access to the vault, keys, database, browser session or transaction data.
import { randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { createConnection } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requirePrivate, trialRoot, trialSocket } from "./plaid-trial.mjs";

const timeout = 9 * 60000;
const messages = {
  locked: "Unlock the trial in Fin, then try again.",
  busy: "A backfill is running or just ran. Try again in a minute.",
  interrupted: "Backfill interrupted. Earlier connections may have finished. Preview before retrying.",
  unavailable: "Start or restart the updated Plaid trial before running backfill.",
};
function count(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error("Invalid count.");
  return n;
}
function date(d) {
  if (typeof d !== "string" || !/^\d{4}-\d\d-\d\d$/.test(d)) throw Error("Invalid date.");
  return d;
}
function group(g) {
  return {
    accounts: count(g.accounts),
    added: count(g.added),
    rows: count(g.rows),
    empty: count(g.empty),
    earliest: g.earliest === null ? null : date(g.earliest),
    latest: g.latest === null ? null : date(g.latest),
  };
}

// Explicitly pick the printable fields. Even an unexpected API reply or a
// future change to its internal format cannot turn this into a data export.
export function summary(r) {
  if (typeof r?.state === "string" && Object.hasOwn(messages, r.state)) return { state: r.state };
  if (!["preview", "applied"].includes(r?.state)) throw Error("Invalid report.");
  return {
    state: r.state,
    start: date(r.start),
    end: date(r.end),
    connections: count(r.connections),
    checked: count(r.checked),
    waiting: count(r.waiting),
    login: count(r.login),
    unavailable: count(r.unavailable),
    failed: count(r.failed),
    limited: count(r.limited),
    bank: group(r.bank),
    investments: group(r.investments),
  };
}

export function describe(r) {
  if (Object.hasOwn(messages, r.state)) return messages[r.state];
  const preview = r.state === "preview";
  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  const row = (label, g) =>
    label +
    " · " +
    plural(g.accounts, "account") +
    " · " +
    plural(g.rows, "local row") +
    (g.earliest ? " (" + g.earliest + " to " + g.latest + ")" : "") +
    (preview ? "" : " · " + g.added + " added") +
    (g.empty ? " · " + g.empty + " with no activity" : "");
  return [
    (preview ? "Local preview" : "Backfill") +
      " · " +
      r.start +
      " to " +
      r.end +
      " · " +
      (preview ? plural(r.connections, "connection") : r.checked + "/" + r.connections + " checked"),
    row("Banks/cards", r.bank),
    row("Investments", r.investments),
    r.limited
      ? plural(r.limited, "bank/card account") +
        (r.limited === 1 ? " has" : " have") +
        " a shorter Link window. Use Accounts → Add history for gaps."
      : "",
    r.waiting ? r.waiting + " still preparing history. Retry later." : "",
    r.login ? "Sign-in required for " + plural(r.login, "connection") + "." : "",
    r.unavailable ? "History unavailable for " + plural(r.unavailable, "connection") + "." : "",
    r.failed ? r.failed + " could not be verified. Check Fin and retry." : "",
    preview
      ? "No Plaid requests or writes. Run with --apply to add missing activity."
      : "Dates reflect local activity. Coverage may be incomplete.",
  ]
    .filter(Boolean)
    .join("\n");
}

let busy = false;
export function forwardHistory(client, api, action) {
  if (!api?.connected || !["preview", "apply"].includes(action)) return client.end('{"state":"unavailable"}');
  if (busy) return client.end('{"state":"busy"}');
  busy = true;
  const history = randomBytes(16).toString("hex");
  let finished = false;
  function finish(report) {
    if (finished) return;
    finished = true;
    busy = false;
    api.off("message", receive);
    api.off("exit", abort);
    client.off("close", abort);
    if (!client.destroyed) client.end(JSON.stringify(report));
  }
  function abort() {
    if (finished) return;
    if (api.connected) api.send({ history, action: "cancel" }, () => {});
    finish({ state: "interrupted" });
  }
  function receive(m) {
    if (m?.history !== history) return;
    try {
      finish(summary(m.report));
    } catch {
      abort();
    }
  }
  client.setTimeout(timeout, abort);
  client.once("close", abort);
  api.once("exit", abort);
  api.on("message", receive);
  api.send({ history, action }, (error) => {
    if (error) abort();
  });
}

export function requestHistory(socket, apply) {
  return new Promise((resolve, reject) => {
    let text = "";
    const client = createConnection(socket, () =>
      client.write(apply ? "history-apply\n" : "history-preview\n"),
    );
    client.setTimeout(timeout + 5000, () => client.destroy(Error("Timeout.")));
    client.on("error", reject);
    client.on("data", (chunk) => {
      text += chunk;
      if (text.length > 2048) client.destroy(Error("Unexpected reply."));
    });
    client.once("end", () => {
      try {
        resolve(summary(JSON.parse(text)));
      } catch {
        resolve({ state: text.startsWith("Fin is ") ? "unavailable" : "interrupted" });
      }
    });
  });
}

async function main(args) {
  if (new Set(args).size !== args.length || args.some((x) => !["--apply", "--json"].includes(x))) {
    console.error("Usage: pnpm -s local:trial:backfill [--apply] [--json]");
    return 1;
  }
  let report;
  let requested = false;
  try {
    requirePrivate(trialRoot, true);
    const socket = lstatSync(trialSocket);
    if (!socket.isSocket() || socket.uid !== process.getuid() || socket.mode & 0o077) throw Error();
    requested = true;
    report = await requestHistory(trialSocket, args.includes("--apply"));
  } catch (e) {
    report = {
      state: !requested || ["ENOENT", "ECONNREFUSED"].includes(e.code) ? "unavailable" : "interrupted",
    };
  }
  console.log(args.includes("--json") ? JSON.stringify(report) : describe(report));
  if (Object.hasOwn(messages, report.state)) return 1;
  return report.failed || report.waiting || report.login || report.unavailable ? 2 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
