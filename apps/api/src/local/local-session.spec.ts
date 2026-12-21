import { createHash, scryptSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigService } from "@nestjs/config";
import { LocalSessions } from "./local-session";
import { trialIdleMs, trialLifetimeMs } from "@fin/shared";

describe("Trial lock and code lifetime", () => {
  const first = "first-test-code1";
  const fresh = "second-test-code";
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  let sessions: LocalSessions;
  const unlock = (password = first) => sessions.signIn({ workspace: "personal", password });
  beforeEach(() => {
    jest.useFakeTimers();
    sessions = new LocalSessions(
      new ConfigService({
        NODE_ENV: "test",
        FIN_LOCAL_DIR: "/private/test",
        FIN_LOCAL_TRIAL: "guided",
        FIN_TRIAL_CODE_HASH: hash(first),
      }),
    );
  });
  afterEach(() => {
    sessions.onModuleDestroy();
    jest.useRealTimers();
  });
  it("binds a backfill to the unlocked session without extending it", async () => {
    expect(() => sessions.trialLease()).toThrow();
    await unlock();
    const old = sessions.trialLease();
    sessions.replaceTrialCode(hash(fresh));
    await unlock(fresh);
    expect(old.assertActive).toThrow("expired");
    const current = sessions.trialLease();
    jest.advanceTimersByTime(trialIdleMs - 1);
    current.assertActive();
    jest.advanceTimersByTime(1);
    expect(current.assertActive).toThrow("expired");
  });
  it("keeps a queued sync tied to the issuing unlock without storing its credential", async () => {
    const firstSession = await unlock();
    const { unlockId } = sessions.trialLease(firstSession.user);
    expect(unlockId).toBeTruthy();
    expect(unlockId).not.toBe(firstSession.token);
    expect(JSON.stringify(firstSession)).not.toContain(unlockId);
    sessions.trialLease(unlockId).assertActive();
    sessions.replaceTrialCode(hash(fresh));
    const next = await unlock(fresh);
    expect(sessions.trialLease(next.user).unlockId).not.toBe(unlockId);
    expect(() => sessions.trialLease(firstSession.user)).toThrow();
    expect(() => sessions.trialLease(unlockId)).toThrow();
    jest.advanceTimersByTime(trialIdleMs);
    expect(() => sessions.trialLease(next.user)).toThrow();
  });
  it("consumes a code atomically and replaces the existing browser session", async () => {
    const [attempt, replay] = await Promise.allSettled([unlock(), unlock()]);
    expect(attempt.status).toBe("fulfilled");
    expect(replay.status).toBe("rejected");
    if (attempt.status !== "fulfilled") throw Error("Expected a session");
    sessions.replaceTrialCode(hash(fresh));
    const next = await unlock(fresh);
    expect(() => sessions.resolve(attempt.value.token)).toThrow("expired");
    sessions.revoke(next.token);
    await expect(unlock(fresh)).rejects.toThrow("fresh code");
  });
  it("rejects a replaced code and expires an unused one after five minutes", async () => {
    sessions.replaceTrialCode(hash(fresh));
    await expect(unlock()).rejects.toThrow("fresh code");
    jest.advanceTimersByTime(5 * 60_000);
    await expect(unlock(fresh)).rejects.toThrow("fresh code");
  });
  it("expires while polling and closes any pending Link immediately", async () => {
    const { token } = await unlock();
    const close = jest.fn();
    sessions.onRevoke(close);
    jest.advanceTimersByTime(trialIdleMs - 1);
    expect(sessions.resolve(token).localTrial).toBe("guided");
    jest.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(() => sessions.activity(token)).toThrow("expired");
  });
  it("accepts human activity but enforces an absolute deadline", async () => {
    const start = Date.now();
    const { token, expiresAt } = await unlock();
    expect(expiresAt - start).toBe(trialLifetimeMs);
    for (let i = 0; i < 5; i++) {
      jest.advanceTimersByTime(5 * 60_000);
      sessions.activity(token);
    }
    jest.advanceTimersByTime(expiresAt - Date.now());
    expect(() => sessions.resolve(token)).toThrow("expired");
  });
  it("checks wall time on wake without waiting for the timer callback", async () => {
    const { token } = await unlock();
    jest.setSystemTime(Date.now() + trialIdleMs + 1);
    expect(() => sessions.resolve(token)).toThrow("expired");
  });
});

describe("Private workspace credential lifecycle", () => {
  const current = "A private test workspace";
  const next = "Second local password";
  let directory: string;
  let sessions: LocalSessions;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "fin-password-"));
    sessions = new LocalSessions(new ConfigService({ FIN_LOCAL_DIR: directory, NODE_ENV: "test" }));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  it("locks valid but idle sessions at the absolute expiry time", async () => {
    const sample = await sessions.signIn({ workspace: "sample" });
    expect(sessions.resolve(sample.token)).toEqual(sample.user);
    jest.spyOn(Date, "now").mockReturnValue(sample.expiresAt);
    expect(() => sessions.resolve(sample.token)).toThrow("expired");
  });
  it("rejects access outside local mode", async () => {
    const production = new LocalSessions(
      new ConfigService({ FIN_LOCAL_DIR: directory, NODE_ENV: "production" }),
    );
    await expect(production.signIn({ workspace: "sample" })).rejects.toThrow("Not Found");
  });
  it("upgrades an older verifier on login, then invalidates every personal token on rotation", async () => {
    const salt = "a".repeat(32);
    writeFileSync(sessions.file, salt + "." + scryptSync(current, salt, 64).toString("hex"));
    const one = await sessions.signIn({ workspace: "personal", password: current });
    const two = await sessions.signIn({ workspace: "personal", password: current });
    expect(readFileSync(sessions.file, "utf8")).toMatch(/^v2\./);
    const sample = await sessions.signIn({ workspace: "sample" });
    await expect(sessions.changePassword(sample.token, { current, next })).rejects.toThrow("Unlock");
    await expect(sessions.changePassword(one.token, { current: "incorrect secret", next })).rejects.toThrow(
      "incorrect",
    );
    const change = sessions.changePassword(two.token, { current, next });
    await expect(sessions.signIn({ workspace: "personal", password: current })).rejects.toThrow(
      "in progress",
    );
    await change;
    for (const token of [one.token, two.token]) expect(() => sessions.resolve(token)).toThrow("expired");
    expect(sessions.resolve(sample.token)).toEqual(sample.user);
    await expect(sessions.signIn({ workspace: "personal", password: current })).rejects.toThrow("Incorrect");
    const fresh = await sessions.signIn({ workspace: "personal", password: next });
    expect(fresh.user).toEqual(one.user);
  }, 15000);
  it("never treats an empty or broken verifier as a new workspace", async () => {
    writeFileSync(sessions.file, "");
    await expect(sessions.signIn({ workspace: "personal", password: next })).rejects.toThrow("damaged");
    expect(readFileSync(sessions.file, "utf8")).toBe("");
  });
});
