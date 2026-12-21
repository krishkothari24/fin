import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { auditSummary, checkDependencies, monitorDependencies } from "../scripts/dependency-check.mjs";

const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
const output = (issue = {}) =>
  JSON.stringify({ metadata: { vulnerabilities: { ...counts, ...issue }, totalDependencies: 12 } });

test("only a complete report without advisories says the check is clean", () => {
  assert.match(auditSummary(output(), 0).message, /No known advisories/);
  assert.equal(auditSummary(output({ low: 2 }), 1).exit, 0);
  assert.match(auditSummary(output({ moderate: 2 }), 1).message, /2 moderate/);
  assert.equal(auditSummary(output({ high: 1 }), 1).exit, 1);
  assert.equal(auditSummary(output({ critical: 1 }), 0).exit, 1);
  for (const [data, status] of [
    ["sensitive-sentinel", 1],
    [output(), 1],
    [output(), null],
    [output({ low: -1 }), 0],
    [output({ high: "0" }), 0],
    [JSON.stringify({ metadata: { vulnerabilities: counts, totalDependencies: 0 } }), 0],
    [JSON.stringify({ error: { message: "sensitive-sentinel" } }), 1],
  ]) {
    const result = auditSummary(data, status);
    assert.equal(result.exit, 2);
    assert.doesNotMatch(result.message, /sensitive-sentinel|No known advisories/);
  }
});

test("the audit process receives only a lockfile, anonymous project stub and minimal environment", async () => {
  let path;
  const result = await checkDependencies(undefined, async (command, args, { cwd, env, timeout }) => {
    path = cwd;
    assert.equal(command, "pnpm");
    assert.deepEqual(args, ["audit", "--json", "--registry=https://registry.npmjs.org"]);
    assert.deepEqual((await readdir(cwd)).sort(), ["package.json", "pnpm-lock.yaml"]);
    assert.deepEqual(Object.keys(env).sort(), [
      "CHECKPOINT_DISABLE",
      "CI",
      "HOME",
      "NO_UPDATE_NOTIFIER",
      "PATH",
      "TMPDIR",
    ]);
    assert.equal(env.HOME, cwd);
    assert.equal(env.TMPDIR, cwd);
    assert.equal(timeout, 15_000);
    assert.equal((await stat(cwd)).mode & 0o077, 0);
    assert.equal((await stat(join(cwd, "pnpm-lock.yaml"))).mode & 0o077, 0);
    const manifest = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
    assert.deepEqual(manifest, { name: "anonymous", private: true, version: "1.0.0" });
    return { stdout: output() };
  });
  assert.equal(result.exit, 0);
  await assert.rejects(stat(path), { code: "ENOENT" });
});

test("registry failures and high-severity results stay distinct and both remove the scratch directory", async () => {
  for (const [code, stdout, exit] of [
    [1, output({ high: 2 }), 1],
    ["ETIMEDOUT", "sensitive-sentinel", 2],
  ]) {
    let path;
    const result = await checkDependencies(undefined, async (_command, _args, { cwd }) => {
      path = cwd;
      throw Object.assign(Error("sensitive-sentinel"), { code, stdout });
    });
    assert.equal(result.exit, exit);
    assert.doesNotMatch(result.message, /sensitive-sentinel/);
    await assert.rejects(stat(path), { code: "ENOENT" });
  }
});

test("monitor retries an unavailable check in one hour, then checks daily only while running", async (t) => {
  const hour = 60 * 60_000;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reports = [];
  const complete = () => new Promise((resolve) => setImmediate(resolve));
  let current;
  const stop = monitorDependencies(
    { exit: 2 },
    (result) => reports.push(result.exit),
    async (signal) => {
      current = signal;
      return { exit: 0 };
    },
  );
  t.mock.timers.tick(hour);
  await complete();
  assert.deepEqual(reports, [0]);
  t.mock.timers.tick(24 * hour - 1);
  await complete();
  assert.deepEqual(reports, [0]);
  t.mock.timers.tick(1);
  await complete();
  assert.deepEqual(reports, [0, 0]);
  stop();
  assert.equal(current.aborted, true);
  t.mock.timers.tick(48 * hour);
  await complete();
  assert.deepEqual(reports, [0, 0]);
});
