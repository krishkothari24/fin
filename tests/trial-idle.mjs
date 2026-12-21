import assert from "node:assert/strict";
import test from "node:test";
import { watchTrialIdle } from "../scripts/trial-idle.mjs";

const minute = 60_000;
function trial(t) {
  const clock = t.mock.timers;
  clock.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 1) });
  const expire = t.mock.fn();
  const timer = watchTrialIdle(expire);
  t.after(() => timer.close());
  const active = (duration = 10 * minute) => timer.check({ trialLockAt: Date.now() + duration });
  const lock = () => timer.check({ trialLockAt: null });
  const count = () => expire.mock.callCount();
  return { clock, timer, active, lock, count };
}

test("an unattended launcher expires even without an initial browser sign-in", (t) => {
  const { clock, timer, count } = trial(t);
  clock.tick(14 * minute);
  for (const message of [
    "fin-trial-code-ready",
    "fin-trial-unlocked",
    { trial: "synced" },
    { trialLockAt: Date.now() + 24 * 60 * minute },
    { trialLockAt: "invalid" },
  ])
    timer.check(message);
  assert.equal(timer.remaining(), minute);
  assert.equal(count(), 0);
  clock.tick(minute);
  assert.equal(count(), 1);
  clock.tick(minute);
  assert.equal(count(), 1);
});

test("authenticated interaction extends the window, a late lock never extends it", (t) => {
  const { clock, timer, active, lock, count } = trial(t);
  active();
  clock.tick(8 * minute);
  active();
  clock.tick(11 * minute);
  lock();
  assert.equal(timer.remaining(), 4 * minute);
  assert.equal(count(), 0);
  clock.tick(4 * minute);
  assert.equal(count(), 1);
});

test("manual lock or reload gives five minutes to sign back in", (t) => {
  const { clock, timer, active, lock, count } = trial(t);
  active();
  lock();
  assert.equal(timer.remaining(), 5 * minute);
  clock.tick(4 * minute);
  active();
  clock.tick(2 * minute);
  assert.equal(count(), 0);
  // Only a minute remains until the API's absolute deadline.
  active(minute);
  assert.equal(timer.remaining(), 6 * minute);
  clock.tick(6 * minute);
  assert.equal(count(), 1);
});

test("waking after expiry cannot revive a vault before the next timer tick", (t) => {
  const { clock, active, lock, count } = trial(t);
  active();
  clock.setTime(Date.now() + 24 * 60 * minute);
  active();
  lock();
  assert.equal(count(), 1);
});

test("normal shutdown cancels the deadline and ignores later IPC", (t) => {
  const { clock, timer, active, count } = trial(t);
  timer.close();
  active();
  clock.tick(30 * minute);
  assert.equal(count(), 0);
});
