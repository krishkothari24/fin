import { Logger } from "@nestjs/common";
import type { CryptoService } from "../crypto/crypto.service";
import type { PlaidService } from "../plaid/plaid.service";
import type { PrismaOwnerService } from "../prisma/prisma-owner.service";
import { SyncService } from "./sync.service";

const initial = JSON.stringify({ version: 1, cursors: { bank: "b1", card: "c1" } });
const page = {
  accounts: [],
  added: [],
  modified: [],
  removed: [],
  has_more: false,
  transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
};

function fixture(transactionsCursor = initial) {
  const item = {
    transactionsCursor,
    investmentSyncVersion: 3,
    accessTokenCiphertext: "test",
    // The database may return accounts in a different order on each refresh.
    accounts: [
      { id: "card", plaidAccountId: "plaid-card", type: "credit", subtype: "credit card" },
      { id: "bank", plaidAccountId: "plaid-bank", type: "depository", subtype: "checking" },
    ],
  };
  const db = {
    plaidItem: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    transaction: { deleteMany: jest.fn() },
  };
  const prisma = {
    plaidItem: { findFirst: jest.fn().mockResolvedValue(item), updateMany: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn((run) => run(db)),
  };
  const transactionsSync = jest.fn();
  const service = new SyncService(
    prisma as unknown as PrismaOwnerService,
    { trial: true, transactionsSync } as unknown as PlaidService,
    { decrypt: () => "test" } as unknown as CryptoService,
  );
  return { service, transactionsSync, db, prisma };
}

describe("trial transaction sync with multiple selected accounts", () => {
  afterEach(() => jest.restoreAllMocks());

  const pin = { plaidAccountId: "pinned", type: "depository", subtype: "checking" };
  it("stops an unlock sync before another page or cursor write when the user locks Fin", async () => {
    const { service, transactionsSync, prisma } = fixture();
    let locked = false;
    transactionsSync.mockImplementation(async () => {
      locked = true;
      return { ...page, has_more: true, next_cursor: "new" };
    });
    await expect(
      service.syncItem("item", () => {
        if (locked) throw Error("locked");
      }),
    ).rejects.toThrow("locked");
    expect(transactionsSync).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.plaidItem.updateMany).not.toHaveBeenCalled();
  });
  it("aborts a history replay if an intermediate cursor cycles back", async () => {
    const { service, transactionsSync } = fixture();
    for (const next_cursor of ["one", "two", "one"])
      transactionsSync.mockResolvedValueOnce({ ...page, has_more: true, next_cursor });
    await expect(service.readTrialHistory("test", pin, () => {})).rejects.toThrow("pagination");
    expect(transactionsSync).toHaveBeenCalledTimes(3);
  });

  it.each([
    { has_more: undefined },
    { removed: [{ transaction_id: "history:protected" }] },
    { added: [{ account_id: "pinned", transaction_id: "history:protected" }] },
    { modified: [{ account_id: "pinned", pending_transaction_id: "history:protected" }] },
    { added: [{ account_id: "pinned", transaction_id: "r", pending: false, date: "2026-02-30" }] },
  ])("rejects an incomplete page or a collision with a local statement %#", async (change) => {
    const { service, transactionsSync } = fixture();
    transactionsSync.mockResolvedValueOnce({ ...page, ...change });
    await expect(service.readTrialHistory("test", pin, () => {})).rejects.toThrow();
  });

  it("restarts a mutated replay from the beginning without committing the live cursor", async () => {
    const { service, transactionsSync, prisma } = fixture();
    transactionsSync
      .mockResolvedValueOnce({ ...page, has_more: true, next_cursor: "temporary" })
      .mockRejectedValueOnce({
        response: { data: { error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" } },
      })
      .mockResolvedValueOnce({ ...page, next_cursor: "new" });
    await expect(service.readTrialHistory("test", pin, () => {})).resolves.toEqual([]);
    expect(transactionsSync.mock.calls.map((call) => call[1])).toEqual([undefined, "temporary", undefined]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("advances only ready accounts and limits removals with no account ID to their own stream", async () => {
    const { service, transactionsSync, db } = fixture();
    transactionsSync
      .mockResolvedValueOnce({ ...page, next_cursor: "c2", removed: [{ transaction_id: "removed" }] })
      .mockResolvedValueOnce({ ...page, next_cursor: "", transactions_update_status: "NOT_READY" });
    const result = await service.syncItem("item");
    expect(result).toMatchObject({ pending: true, pages: 2, removed: 1 });
    expect(transactionsSync.mock.calls).toEqual([
      ["test", "c1", "plaid-card"],
      ["test", "b1", "plaid-bank"],
    ]);
    const claim = db.plaidItem.updateMany.mock.calls[0][0];
    expect(claim.where).toEqual({ id: "item", transactionsCursor: initial, investmentSyncVersion: 3 });
    expect(JSON.parse(claim.data.transactionsCursor)).toEqual({
      version: 1,
      cursors: { bank: "b1", card: "c2" },
    });
    expect(db.transaction.deleteMany).toHaveBeenCalledTimes(1);
    expect(db.transaction.deleteMany).toHaveBeenCalledWith({
      where: { accountId: { in: ["card"] }, plaidTransactionId: { in: ["removed"] } },
    });
  });

  it("discards all fetched pages if a second stream includes activity for the first account", async () => {
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    const { service, transactionsSync, prisma } = fixture();
    transactionsSync
      .mockResolvedValueOnce({ ...page, next_cursor: "c2" })
      .mockResolvedValueOnce({ ...page, next_cursor: "b2", added: [{ account_id: "plaid-card" }] });
    await expect(service.syncItem("item")).rejects.toThrow("Transaction sync failed");
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.plaidItem.updateMany).toHaveBeenCalledWith({
      where: { id: "item", transactionsCursor: initial, investmentSyncVersion: 3 },
      data: { status: "error" },
    });
  });

  it("stops before calling Plaid when saved cursors refer to a different set of accounts", async () => {
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    const { service, transactionsSync, prisma } = fixture(
      JSON.stringify({ version: 1, cursors: { bank: "b1", other: "c1" } }),
    );
    await expect(service.syncItem("item")).rejects.toThrow("Transaction sync failed");
    expect(transactionsSync).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
