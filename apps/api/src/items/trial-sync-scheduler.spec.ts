import { createHash } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { LocalSessions } from "../local/local-session";
import type { ItemsService } from "./items.service";
import { TrialSyncScheduler } from "./trial-sync-scheduler";

jest.mock("../sync/queue.service", () => ({ QueueService: class {} }));

describe("scheduled trial sync", () => {
  const code = "fake-unlock-code";
  const codeHash = createHash("sha256").update(code).digest("hex");
  const fiveMinutes = 5 * 60_000;
  let sessions: LocalSessions;
  let scheduler: TrialSyncScheduler;
  let syncAll: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    const config = new ConfigService({
      NODE_ENV: "test",
      FIN_LOCAL_DIR: "/private/test",
      FIN_LOCAL_TRIAL: "guided",
      FIN_TRIAL_CODE_HASH: codeHash,
    });
    sessions = new LocalSessions(config);
    syncAll = jest.fn().mockResolvedValue(undefined);
    scheduler = new TrialSyncScheduler(config, sessions, {
      syncAll,
    } as unknown as ItemsService);
  });

  afterEach(() => {
    scheduler.onModuleDestroy();
    sessions.onModuleDestroy();
    jest.useRealTimers();
  });

  it("checks due connections with the current unlock and permits idle expiration", async () => {
    scheduler.onModuleInit();
    await jest.advanceTimersByTimeAsync(fiveMinutes);
    expect(syncAll).not.toHaveBeenCalled();

    sessions.replaceTrialCode(codeHash);
    const { token } = await sessions.signIn({
      workspace: "personal",
      password: code,
    });
    const { unlockId, userId } = sessions.trialLease();
    await jest.advanceTimersByTimeAsync(fiveMinutes);
    expect(syncAll).toHaveBeenCalledTimes(1);
    expect(syncAll).toHaveBeenCalledWith(
      expect.objectContaining({ unlockId, userId }),
      "scheduled",
    );

    await jest.advanceTimersByTimeAsync(fiveMinutes);
    expect(() => sessions.resolve(token)).toThrow("expired");
    expect(syncAll).toHaveBeenCalledTimes(1);
  });

  it("clears the scheduled check on shutdown", async () => {
    await sessions.signIn({ workspace: "personal", password: code });
    scheduler.onModuleInit();
    scheduler.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(fiveMinutes);
    expect(syncAll).not.toHaveBeenCalled();
  });
});
