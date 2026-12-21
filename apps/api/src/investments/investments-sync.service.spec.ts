import type { CryptoService } from "../crypto/crypto.service";
import type { PlaidService } from "../plaid/plaid.service";
import type { PrismaOwnerService } from "../prisma/prisma-owner.service";
import { InvestmentsSyncService } from "./investments-sync.service";

it.each(["holdings", "activity"])(
  "discards a locked trial's %s and stops before the next read",
  async (stage) => {
    const pin = { plaidAccountId: "investment", type: "investment", subtype: "brokerage" };
    const accounts = [
      {
        account_id: pin.plaidAccountId,
        type: pin.type,
        subtype: pin.subtype,
        balances: { iso_currency_code: "USD" },
      },
    ];
    let locked = false;
    const db = {
      plaidItem: {
        findUnique: jest.fn().mockResolvedValue({
          accessTokenCiphertext: "test",
          investmentSyncVersion: 1,
          accounts: [pin],
        }),
      },
      $transaction: jest.fn(),
    };
    const provider = {
      trial: true,
      investmentsHoldings: jest.fn(async () => {
        locked = stage === "holdings";
        return { accounts, holdings: [], securities: [] };
      }),
      investmentsTransactions: jest.fn(async (_token: string, _start: string, end: string) => {
        locked = true;
        return {
          accounts,
          securities: [],
          total_investment_transactions: 2,
          investment_transactions: [
            { investment_transaction_id: "tx", date: end, account_id: pin.plaidAccountId },
          ],
        };
      }),
    };
    const service = new InvestmentsSyncService(
      db as unknown as PrismaOwnerService,
      provider as unknown as PlaidService,
      { decrypt: () => "fake" } as unknown as CryptoService,
    );
    await expect(
      service.syncItem("test", () => {
        if (locked) throw Error("locked");
      }),
    ).rejects.toThrow("locked");
    expect(provider.investmentsHoldings).toHaveBeenCalledWith("fake", [pin.plaidAccountId]);
    expect(provider.investmentsTransactions).toHaveBeenCalledTimes(stage === "holdings" ? 0 : 1);
    expect(db.$transaction).not.toHaveBeenCalled();
  },
);
