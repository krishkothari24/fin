import { ConfigService } from "@nestjs/config";
import { AccountBase, Products } from "plaid";
import { PrismaService } from "../prisma/prisma.service";
import { QueueService } from "../sync/queue.service";
import { PlaidService } from "../plaid/plaid.service";
import { CryptoService } from "../crypto/crypto.service";
import { ItemsService } from "./items.service";

jest.mock("../sync/queue.service", () => ({ QueueService: class {} }));
const config = new ConfigService({
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  PLAID_ENV: "sandbox",
  PLAID_REDIRECT_URI: "https://app.example.com/plaid/callback",
});

function fixture(types: string[], settings: ConfigService = config) {
  const plaid = {
    getTrialSelection: jest.fn(),
    exchangePublicToken: jest
      .fn()
      .mockResolvedValue({ accessToken: "test-private-value", itemId: "item-provider" }),
    getItemInstitution: jest.fn().mockResolvedValue("ins_42"),
    getInstitutionName: jest.fn().mockResolvedValue("Sample brokerage"),
    getAccounts: jest.fn().mockResolvedValue(
      types.map(
        (type, i) =>
          ({
            type,
            account_id: "acc" + i,
            name: "Account " + i,
            balances: { current: 42, iso_currency_code: "USD" },
          }) as AccountBase,
      ),
    ),
    removeItem: jest.fn().mockResolvedValue(true),
  };
  const prisma = {
    withUserContext: (_user: string, run: () => unknown) => run(),
    $executeRaw: jest.fn().mockResolvedValue(1),
    profile: { upsert: jest.fn() },
    account: { findMany: jest.fn(), deleteMany: jest.fn(), update: jest.fn() },
    plaidItem: {
      create: jest.fn().mockResolvedValue({ id: "local-id" }),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
    },
  };
  const queue = {
    started: true,
    enqueueSync: jest.fn(),
    enqueueInvestmentsSync: jest.fn(),
    enqueueLiabilitiesSync: jest.fn(),
    enqueueRecurringSync: jest.fn(),
  };
  const crypto = new CryptoService(config);
  const service = new ItemsService(
    plaid as unknown as PlaidService,
    prisma as unknown as PrismaService,
    crypto,
    queue as unknown as QueueService,
    settings,
  );
  return { service, prisma, queue, plaid, crypto };
}

describe("private trial sync", () => {
  const now = Date.parse("2026-03-09T00:00:00Z");
  const sixHours = 6 * 60 * 60 * 1000;
  const item = (id: string, age: number | null = sixHours) => ({
    id,
    source: "plaid",
    status: "good",
    _count: { accounts: 1 },
    lastSyncedAt: age == null ? null : new Date(now - age),
    syncProgress: {},
  });
  const lease = { userId: "u", unlockId: "unrelated-to-token", assertActive: jest.fn() };
  function batch(rows: object[]) {
    const f = fixture(["depository"], new ConfigService({ FIN_LOCAL_TRIAL: "guided" }));
    f.prisma.plaidItem.findMany.mockResolvedValue(rows);
    f.prisma.plaidItem.findFirst.mockImplementation(async ({ where: { id } }) => ({
      ...item(id),
      accessTokenCiphertext: f.crypto.encrypt("private-" + id),
    }));
    f.prisma.account.findMany.mockResolvedValue([
      { id: "account", plaidAccountId: "acc0", type: "depository", subtype: null },
    ]);
    return f;
  }
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
    lease.assertActive.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it.each(["unlock", "scheduled"] as const)("uses a rolling six-hour cutoff for %s syncs", async (trigger) => {
    const { service, prisma, plaid, queue } = batch([
      item("fresh", sixHours - 1),
      item("due"),
      item("never", null),
      item("future", -1),
      { ...item("local"), source: "csv" },
      { ...item("reauth"), status: "login_required" },
      { ...item("unverified"), _count: { accounts: 0 } },
      ...["syncing", "waiting"].map((state) => ({
        ...item(state),
        syncProgress: { transactions: { state, checkedAt: new Date().toISOString() } },
      })),
    ]);
    await expect(service.syncAll(lease, trigger)).resolves.toEqual({
      queued: 2,
      recent: 2,
      busy: 2,
      needsAttention: 2,
      failed: 0,
    });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    expect(plaid.getAccounts).toHaveBeenCalledTimes(2);
    expect(queue.enqueueSync.mock.calls).toEqual([
      ["due", lease.unlockId],
      ["never", lease.unlockId],
    ]);
    expect(queue.enqueueInvestmentsSync).not.toHaveBeenCalled();
    expect(queue.enqueueRecurringSync).not.toHaveBeenCalled();
    expect(queue.enqueueLiabilitiesSync).not.toHaveBeenCalled();
    expect(plaid.removeItem).not.toHaveBeenCalled();
    expect(plaid.exchangePublicToken).not.toHaveBeenCalled();
    expect(prisma.plaidItem.updateMany).not.toHaveBeenCalled();
  });

  it("isolates provider failures, preserves the last sync and allows manual retry inside the cooldown", async () => {
    const { service, plaid, prisma, queue } = batch([item("down"), item("ok")]);
    plaid.getAccounts.mockRejectedValueOnce(Error("private-provider-error"));
    const result = await service.syncAll(lease, "unlock");
    expect(result).toEqual({ queued: 1, recent: 0, busy: 0, needsAttention: 0, failed: 1 });
    expect(prisma.plaidItem.updateMany).toHaveBeenCalledWith({
      where: { id: "down", userId: "u", status: "good", lastSyncedAt: new Date(now - sixHours) },
      data: { status: "error" },
    });
    expect(queue.enqueueSync).toHaveBeenCalledWith("ok", lease.unlockId);
    prisma.$executeRaw.mockResolvedValue(0);
    await expect(service.syncAll(lease, "scheduled")).resolves.toMatchObject({ recent: 2, queued: 0 });
    expect(plaid.getAccounts).toHaveBeenCalledTimes(2);
    prisma.plaidItem.findMany.mockResolvedValue([item("down"), item("ok", 1)]);
    await expect(service.syncAll(lease, "manual")).resolves.toMatchObject({ queued: 2 });
    expect(plaid.getAccounts).toHaveBeenCalledTimes(4);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(4);
  });

  it("rejects a changed account list before writing balances or scheduling a worker", async () => {
    const { service, prisma, queue, plaid } = batch([item("changed")]);
    plaid.getAccounts.mockResolvedValueOnce([
      { account_id: "unapproved", type: "depository", balances: { iso_currency_code: "USD" } },
    ]);
    await expect(service.syncAll(lease, "manual")).resolves.toMatchObject({ failed: 1, queued: 0 });
    expect(queue.enqueueSync).not.toHaveBeenCalled();
    expect(prisma.account.update).not.toHaveBeenCalled();
    expect(prisma.account.deleteMany).not.toHaveBeenCalled();
    expect(plaid.removeItem).not.toHaveBeenCalled();
  });

  it("stops on lock and releases the batch guard, including during a balance read", async () => {
    const { service, plaid, queue, prisma } = batch([item("first"), item("second")]);
    plaid.getAccounts.mockImplementationOnce(async () => {
      lease.assertActive.mockImplementation(() => {
        throw Error("locked");
      });
      return [];
    });
    const running = service.syncAll(lease, "manual");
    await expect(service.syncAll(lease, "manual")).rejects.toThrow("already in progress");
    await expect(running).rejects.toThrow("locked");
    expect(plaid.getAccounts).toHaveBeenCalledTimes(1);
    expect(prisma.account.update).not.toHaveBeenCalled();
    expect(prisma.plaidItem.updateMany).not.toHaveBeenCalled();
    expect(queue.enqueueSync).not.toHaveBeenCalled();
    lease.assertActive.mockReset();
    await expect(service.syncAll(lease, "manual")).resolves.toMatchObject({ queued: 2 });
  });

  it("does not contact providers when unavailable, offline or outside this trial", async () => {
    for (const settings of [{}, { FIN_LOCAL_TRIAL: "guided", FIN_BANK_SYNC: "off" }]) {
      const { service, plaid } = fixture([], new ConfigService(settings));
      await expect(service.syncAll(lease, "manual")).rejects.toThrow();
      expect(plaid.getAccounts).not.toHaveBeenCalled();
    }
    const { queue, service, plaid } = batch([item("due")]);
    queue.started = false;
    await expect(service.syncAll(lease, "unlock")).rejects.toThrow("queue");
    expect(plaid.getAccounts).not.toHaveBeenCalled();
  });
});

describe("Plaid lifecycle without external credentials", () => {
  function selectionFixture() {
    const { service, prisma, plaid, crypto } = fixture(
      ["investment"],
      new ConfigService({ FIN_LOCAL_TRIAL: "guided" }),
    );
    const saved = ["a", "b", "c"].map((id) => ({
      id,
      plaidAccountId: "p" + id,
      type: "investment",
      subtype: "brokerage",
    }));
    prisma.plaidItem.findFirst.mockResolvedValue({
      id: "item",
      userId: "u",
      institutionId: "ins",
      source: "plaid",
      accessTokenCiphertext: crypto.encrypt("test"),
    });
    prisma.account.findMany.mockResolvedValue(saved);
    const proof = {
      kind: "brokerage" as const,
      linkToken: "link-production-test",
      removeAccountId: "b",
      accountIds: ["pa", "pc"],
      assertActive: jest.fn(),
      pickerShown: true,
    };
    const previous = saved.map((a) => ({
      account_id: a.plaidAccountId,
      type: a.type,
      subtype: a.subtype,
      balances: { iso_currency_code: "USD" },
    }));
    return { service, prisma, plaid, previous, proof };
  }
  it("never applies a different deletion or silently widens a single-account request", async () => {
    const { service, prisma, plaid, proof } = selectionFixture();
    await expect(service.createSelectionLinkToken("u", "item", "outside")).rejects.toThrow(
      "under this login",
    );
    for (const ids of [["pa", "pb"], ["pc"], ["pa", "pc", "pd"]]) {
      await expect(service.updateSelection("u", "item", { ...proof, accountIds: ids })).rejects.toThrow(
        "No local accounts were changed",
      );
    }
    expect(plaid.getAccounts).not.toHaveBeenCalled();
    expect(prisma.plaidItem.update).not.toHaveBeenCalled();
    expect(prisma.account.deleteMany).not.toHaveBeenCalled();
    expect(plaid.removeItem).not.toHaveBeenCalled();
    expect(plaid.exchangePublicToken).not.toHaveBeenCalled();
  });
  it("does not retry a provider error or expose its details", async () => {
    const { service, prisma, plaid, proof } = selectionFixture();
    plaid.getAccounts.mockRejectedValue({ response: { data: { error_code: "ITEM_LOGIN_REQUIRED" } } });
    await expect(service.updateSelection("u", "item", proof)).rejects.toThrow(
      "couldn’t read the current account list from Plaid",
    );
    expect(plaid.getAccounts).toHaveBeenCalledTimes(1);
    expect(prisma.plaidItem.update).not.toHaveBeenCalled();
    expect(prisma.account.deleteMany).not.toHaveBeenCalled();
  });
  it("stops before another read if the workspace locks during the wait", async () => {
    const { service, prisma, plaid, proof, previous } = selectionFixture();
    plaid.getAccounts.mockImplementationOnce(async () => {
      setImmediate(() => {
        proof.assertActive.mockImplementation(() => {
          throw Error("Session locked");
        });
      });
      return previous;
    });
    await expect(service.updateSelection("u", "item", proof)).rejects.toThrow("Session locked");
    expect(plaid.getAccounts).toHaveBeenCalledTimes(1);
    expect(prisma.plaidItem.update).not.toHaveBeenCalled();
    expect(prisma.account.deleteMany).not.toHaveBeenCalled();
  });
  it("stops immediately if the first list is neither the old nor the selected set", async () => {
    const { service, prisma, plaid, proof, previous } = selectionFixture();
    const selected = [previous[0], previous[2]];
    plaid.getAccounts
      .mockResolvedValueOnce([...selected, { ...previous[1], account_id: "unknown" }])
      .mockResolvedValue(selected);
    await expect(service.updateSelection("u", "item", proof)).rejects.toThrow(
      "No local accounts were changed",
    );
    expect(plaid.getAccounts).toHaveBeenCalledTimes(1);
    expect(prisma.plaidItem.update).not.toHaveBeenCalled();
    expect(prisma.account.deleteMany).not.toHaveBeenCalled();
  });
  it("never exchanges a trial token for duplicate, invalid or unconfirmed accounts, or after lock", async () => {
    const { service, plaid, prisma } = fixture(
      ["investment"],
      new ConfigService({ FIN_LOCAL_TRIAL: "guided" }),
    );
    const proof = {
      kind: "brokerage" as const,
      linkToken: "link-production-test",
      assertActive: jest.fn().mockImplementation(() => {
        throw Error("Session locked");
      }),
    };
    for (const invalid of [{ accountIds: undefined }, { accountIds: ["a", "a"] }, { accountIds: [""] }, {}]) {
      await expect(
        service.exchangeAndStore("u", "public-production-test", { ...proof, ...invalid }),
      ).rejects.toThrow("didn’t request an access token");
    }
    expect(plaid.getTrialSelection).not.toHaveBeenCalled();
    plaid.getTrialSelection.mockResolvedValue({ accountIds: ["a"], institutionId: "ins_test" });
    await expect(
      service.exchangeAndStore("u", "public-production-test", { ...proof, accountIds: [] }),
    ).rejects.toThrow("Session locked");
    expect(proof.assertActive).toHaveBeenCalledTimes(1);
    expect(plaid.exchangePublicToken).not.toHaveBeenCalled();
    expect(prisma.plaidItem.create).not.toHaveBeenCalled();
  });
  it("allows investment-only institutions without requiring the banking product", async () => {
    const api = new PlaidService(config);
    const create = jest
      .spyOn(api["client"], "linkTokenCreate")
      .mockResolvedValue({ data: { link_token: "stub", expiration: "2099" } } as never);
    await api.createLinkToken("u", true);
    await api.createLinkToken("u", false);
    expect(create.mock.calls[0][0]).toMatchObject({
      products: [Products.Investments],
      user: { client_user_id: "u" },
    });
    expect(create.mock.calls[1][0]).toMatchObject({
      products: [Products.Transactions],
      required_if_supported_products: expect.arrayContaining([Products.Liabilities, Products.Investments]),
    });
    await api.createUpdateLinkToken("u", "test-token");
    expect(create.mock.calls[2][0].products).toBeUndefined();
    for (const [input] of create.mock.calls)
      expect(input.redirect_uri).toBe("https://app.example.com/plaid/callback");
  });
  it("persists the encrypted token with the entire graph then queues applicable products only", async () => {
    const { service, prisma, queue, crypto } = fixture(["investment"]);
    const reply = await service.exchangeAndStore("u", "public");
    const saved = prisma.plaidItem.create.mock.calls[0][0].data;
    expect(saved.userId).toBe("u");
    expect(saved.accounts.create).toHaveLength(1);
    expect(saved.accounts.create[0]).not.toHaveProperty("itemId");
    expect(crypto.decrypt(saved.accessTokenCiphertext)).toBe("test-private-value");
    expect(JSON.stringify([saved, reply])).not.toContain("test-private-value");
    expect(queue.enqueueInvestmentsSync).toHaveBeenCalledWith("local-id");
    expect(queue.enqueueSync).not.toHaveBeenCalled();
    expect(queue.enqueueLiabilitiesSync).not.toHaveBeenCalled();
    expect(queue.enqueueRecurringSync).not.toHaveBeenCalled();
  });
  it("schedules transaction, recurring and liability jobs for a card", async () => {
    const { service, queue } = fixture(["credit", "depository"]);
    await service.exchangeAndStore("u", "public");
    for (const job of [queue.enqueueSync, queue.enqueueLiabilitiesSync, queue.enqueueRecurringSync])
      expect(job).toHaveBeenCalledWith("local-id");
    expect(queue.enqueueInvestmentsSync).not.toHaveBeenCalled();
  });
  it("revokes an incomplete connection when storage fails", async () => {
    const { service, prisma, plaid, queue } = fixture(["investment"]);
    prisma.plaidItem.create.mockRejectedValue(new Error("unavailable"));
    await expect(service.exchangeAndStore("u", "public")).rejects.toThrow("unavailable");
    expect(plaid.removeItem).toHaveBeenCalledWith("test-private-value");
    expect(queue.enqueueInvestmentsSync).not.toHaveBeenCalled();
  });
  it("checks ownership before requesting access and retains local data on provider errors", async () => {
    const { service, prisma, plaid, crypto } = fixture([]);
    await expect(service.removeItem("u", "id")).rejects.toThrow("Item not found");
    expect(prisma.plaidItem.findFirst).toHaveBeenCalledWith({ where: { id: "id", userId: "u" } });
    expect(plaid.removeItem).not.toHaveBeenCalled();
    prisma.plaidItem.findFirst.mockResolvedValue({
      id: "id",
      source: "plaid",
      accessTokenCiphertext: crypto.encrypt("test"),
    });
    plaid.removeItem.mockRejectedValue(new Error("offline"));
    await expect(service.removeItem("u", "id")).rejects.toThrow("revoke");
    expect(prisma.plaidItem.delete).not.toHaveBeenCalled();
  });
});
