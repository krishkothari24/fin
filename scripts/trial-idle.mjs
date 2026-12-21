// The launcher owns the volume and outlives the browser. Only the local API
// can send a verified session deadline over its private IPC connection.
const idleMs = 10 * 60_000;
const graceMs = 5 * 60_000;

export function watchTrialIdle(onExpire, grace = graceMs) {
  let deadline = Date.now() + idleMs + grace;
  let timer;
  let closed = false;

  function close() {
    closed = true;
    clearTimeout(timer);
  }
  function check(message) {
    if (closed) return;
    const now = Date.now();
    // Check the old deadline first. A late message on wake cannot revive an
    // expired vault. A lock may shorten, but never lengthen, the grace period.
    if (now < deadline) {
      const lockAt = message?.trialLockAt;
      if (lockAt === null) deadline = Math.min(deadline, now + grace);
      else if (Number.isSafeInteger(lockAt) && lockAt > now && lockAt <= now + idleMs)
        deadline = lockAt + grace;
    }
    if (now >= deadline) {
      close();
      onExpire();
      return;
    }
    // macOS can suspend timers while asleep. Recheck wall time on wake even
    // if the original browser has been closed or the API is unresponsive.
    clearTimeout(timer);
    timer = setTimeout(check, Math.min(deadline - now, 5_000)).unref();
  }
  check();
  return { check, close, remaining: () => Math.max(0, deadline - Date.now()) };
}
