import { strict as assert } from "node:assert";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { describe, forwardHistory, summary } from "../scripts/trial-history.mjs";

const group = {
  added: 0,
  rows: 1,
  empty: 0,
  accounts: 1,
  earliest: "2025-01-01",
  latest: "2025-01-01",
  accountId: "private",
};
const report = {
  state: "preview",
  connections: 2,
  limited: 1,
  start: "2024-12-20",
  end: "2026-12-20",
  bank: group,
  investments: group,
  checked: 0,
  waiting: 0,
  login: 0,
  unavailable: 0,
  failed: 0,
  details: ["private"],
};

test("keeps the report small and never passes through provider fields or errors", () => {
  const clean = summary(report);
  assert.equal(JSON.stringify(clean).includes("private"), false);
  assert.ok(JSON.stringify(clean).length < 512);
  assert.match(describe(clean), /No Plaid requests/);
  assert.deepEqual(summary({ state: "locked", details: ["private"] }), { state: "locked" });
  assert.throws(() => summary({ state: "constructor" }));
  assert.throws(() => summary({ ...report, start: "private" }));
  assert.throws(() => summary({ ...report, bank: { ...group, rows: "private" } }));
  assert.throws(() => summary({ ...report, bank: { ...group, added: -1 } }));
});

test("does not accept secrets, account selectors or unknown flags on the command line", () => {
  const result = spawnSync(process.execPath, ["scripts/trial-history.mjs", "--apply", "private"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Usage/);
  assert.ok(!result.stderr.includes("private"));
});

test("allows a single request, binds the reply and cancels when the caller closes", () => {
  const sent = [];
  const api = Object.assign(new EventEmitter(), {
    connected: true,
    send: (m, cb) => {
      sent.push(m);
      cb();
    },
  });
  const responses = [];
  const client = () =>
    Object.assign(new EventEmitter(), {
      setTimeout: () => {},
      end: (s) => responses.push(JSON.parse(s)),
    });
  const first = client();
  forwardHistory(first, api, "apply");
  forwardHistory(client(), api, "apply");
  api.emit("message", { history: "other", report });
  assert.deepEqual(responses, [{ state: "busy" }]);
  first.emit("close");
  assert.equal(sent[0].action, "apply");
  assert.deepEqual(sent[1], { history: sent[0].history, action: "cancel" });
  assert.equal(api.listenerCount("message"), 0);
  forwardHistory(client(), api, "preview");
  api.emit("message", { history: sent[2].history, report });
  assert.deepEqual(responses.at(-1), summary(report));
  assert.equal(api.listenerCount("message"), 0);
  assert.equal(api.listenerCount("exit"), 0);
});
