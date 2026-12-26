import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { SupabaseJwtGuard } from "../auth/supabase-jwt.guard";
import { historyWindow, plusDays, today } from "../calendar";
import { InvestmentsSyncService } from "../investments/investments-sync.service";
import { CryptoService } from "../crypto/crypto.service";
import { PlaidService } from "../plaid/plaid.service";
import { PrismaService } from "../prisma/prisma.service";
import { SyncService } from "../sync/sync.service";
import { PERSONAL_ID, SAMPLE_ID } from "./identity";
import { IPhoneSyncController } from "./iphone-sync";
import { applyLocalRoutes } from "./local-http";
import { LocalSessions } from "./local-session";

jest.mock("jose", () => ({ createRemoteJWKSet: jest.fn(), jwtVerify: jest.fn() }));

const pin = {
  id: "8ca2c373-965a-45bb-abe4-432876fee9b5", plaidAccountId: "fixture-account",
  name: "Fixture checking", type: "depository", subtype: "checking",
  item: { id: "fixture-item", accessTokenCiphertext: "fixture-ciphertext", investmentSyncVersion: 2 },
};
const providerAccount = {
  account_id: pin.plaidAccountId, name: pin.name, type: pin.type, subtype: pin.subtype,
  balances: { current: 123.45, iso_currency_code: "USD" },
};
function fixture(userId = PERSONAL_ID) {
  const desktop = "Bearer desktop-test-session";
  const session = {
    resolve: jest.fn(() => ({ id: userId, localPlaid: "production" })),
    onRevoke: jest.fn((_callback: (owner: string) => void) => () => {}),
  };
  const findFirst = jest.fn().mockResolvedValue(pin);
  const prisma = {
    account: { findFirst },
    withUserContext: jest.fn(async (_userId: string, run: () => unknown) => run()),
  };
  const pages = jest.fn().mockResolvedValue([{
    accounts: [providerAccount], next_cursor: "next", transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
    added: [{
      transaction_id: "posted", pending_transaction_id: "pending", account_id: pin.plaidAccountId,
      date: "2026-01-01", name: "Coffee", amount: 3.25, iso_currency_code: "USD", pending: false,
    }],
    modified: [],
    removed: [{ transaction_id: "pending" }],
  }]);
  const investmentReader = { readHoldings: jest.fn(), readAccountHistory: jest.fn() };
  const relay = new IPhoneSyncController(
    session as unknown as LocalSessions,
    new ConfigService({ FIN_LOCAL_DIR: "/fixture", FIN_LOCAL_PLAID: "production" }),
    prisma as unknown as PrismaService,
    { decrypt: jest.fn(() => "fixture-access-token") } as unknown as CryptoService,
    { getAccounts: jest.fn().mockResolvedValue([providerAccount]) } as unknown as PlaidService,
    { readPages: pages } as unknown as SyncService,
    investmentReader as unknown as InvestmentsSyncService,
  );
  const pair = () => "Bearer " + relay.redeem({ code: relay.createPairCode(desktop).code }).token;
  return { relay, desktop, pair, findFirst, pages, session, prisma, investmentReader };
}

describe("iPhone relay for existing Mac connections", () => {
  it("authorizes distinct scoped credentials, consumes each code once, and revokes access on lock", async () => {
    const { relay, desktop, session, pages } = fixture();
    const { code } = relay.createPairCode(desktop);
    const header = "Bearer " + relay.redeem({ code }).token;
    expect(() => relay.redeem({ code })).toThrow();
    await expect(relay.changes(desktop, { accountId: pin.id })).rejects.toThrow();
    const [onLock] = session.onRevoke.mock.calls[0];
    onLock(desktop.slice(7));
    await expect(relay.changes(header, { accountId: pin.id })).rejects.toThrow();
    expect(pages).not.toHaveBeenCalled();
    expect(() => fixture(SAMPLE_ID).relay.createPairCode(desktop)).toThrow();
  });

  it("reuses the pinned Plaid reader and returns only the phone's changes", async () => {
    const { relay, pair, findFirst, pages, prisma } = fixture();
    const result = await relay.changes(pair(), { accountId: pin.id, cursor: "phone-previous" });
    expect(prisma.withUserContext).toHaveBeenCalledWith(PERSONAL_ID, expect.any(Function));
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ item: { userId: PERSONAL_ID, source: "plaid" }, id: pin.id }),
    }));
    expect(pages).toHaveBeenCalledWith("fixture-access-token", "phone-previous", pin, expect.any(Function));
    expect(result).toMatchObject({
      cursor: "next", startingCursor: "phone-previous", account: { balance: "123.45" },
      removed: ["pending"],
      transactions: [{ id: "posted", pendingId: "pending", amount: "3.25", date: "2026-01-01" }],
    });
    expect(JSON.stringify(result)).not.toContain("fixture-access-token");
  });

  it("checks ownership before calling Plaid and checks the current selection before returning data", async () => {
    const { relay, pair, findFirst, pages } = fixture();
    const header = pair();
    findFirst.mockResolvedValueOnce(null);
    await expect(relay.changes(header, { accountId: pin.id })).rejects.toThrow("could not find");
    expect(pages).not.toHaveBeenCalled();
    findFirst.mockResolvedValueOnce(pin).mockResolvedValueOnce({
      ...pin, item: { ...pin.item, investmentSyncVersion: 3 },
    });
    await expect(relay.changes(header, { accountId: pin.id })).rejects.toThrow("account changed");
  });

  it("returns a relink state without leaking SDK details", async () => {
    const { relay, pair, pages } = fixture();
    pages.mockRejectedValueOnce({ response: { data: { error_code: "ITEM_LOGIN_REQUIRED", access_token: "private" } } });
    await expect(relay.changes(pair(), { accountId: pin.id })).resolves.toEqual({ state: "reconnect" });
  });

  it("relays investment holdings, tax lots, and paged activity through the Mac reader", async () => {
    const { relay, pair, findFirst, investmentReader } = fixture();
    const investment = { ...pin, type: "investment", subtype: "ira" };
    findFirst.mockResolvedValue(investment);
    const underlying = { security_id: "fund", name: "Fixture Fund", ticker_symbol: "FUND", type: "etf" };
    investmentReader.readHoldings.mockResolvedValue({
      accounts: [{ ...providerAccount, type: "investment", subtype: "ira" }],
      securities: [underlying],
      holdings: [{
        account_id: pin.plaidAccountId, security_id: "fund", quantity: 2.125, institution_value: 222.5,
        cost_basis: 200, iso_currency_code: "USD", tax_lots: [{ quantity: 2.125, cost_basis: 200 }],
      }],
    });
    investmentReader.readAccountHistory.mockResolvedValue({
      securities: new Map(),
      activity: [{
        investment_transaction_id: "trade", account_id: pin.plaidAccountId, security_id: "fund",
        amount: 200, type: "buy", date: today(), quantity: 2.125,
      }],
    });
    const header = pair();
    const result = await relay.investments(header, { accountId: pin.id });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      type: { in: ["investment"] }, item: { userId: PERSONAL_ID, source: "plaid" },
    }) }));
    expect(investmentReader.readAccountHistory).toHaveBeenLastCalledWith(
      "fixture-access-token", [investment], expect.objectContaining(historyWindow()),
    );
    expect(result).toMatchObject({
      state: "ready", account: { balance: "123.45", subtype: "ira" },
      holdings: [{ security: { tickerSymbol: "FUND" }, quantity: "2.125", taxLots: [{ basis: "200" }] }],
      history: { transactions: [{ id: "trade", type: "buy", amount: "200" }] },
    });
    const through = plusDays(today(), -80);
    investmentReader.readAccountHistory.mockRejectedValueOnce({ response: { data: { error_code: "PRODUCT_NOT_READY" } } });
    await expect(relay.investments(header, { accountId: pin.id, through })).resolves.toMatchObject({
      state: "ready", history: null, holdings: [{ id: "fund" }],
    });
    expect(investmentReader.readAccountHistory).toHaveBeenLastCalledWith(
      "fixture-access-token", [investment], expect.objectContaining({ start: through, end: today() }),
    );
  });

  it("accepts native relay requests through the trial HTTP gate without opening other writes", async () => {
    const { desktop, session, prisma, pages } = fixture();
    const config = new ConfigService({ FIN_LOCAL_DIR: "/fixture", FIN_LOCAL_PLAID: "production", FIN_LOCAL_TRIAL: "guided" });
    const module = await Test.createTestingModule({
      controllers: [IPhoneSyncController],
      providers: [
        { provide: LocalSessions, useValue: session },
        { provide: ConfigService, useValue: config },
        { provide: APP_GUARD, useClass: SupabaseJwtGuard },
        { provide: PrismaService, useValue: prisma },
        { provide: CryptoService, useValue: { decrypt: () => "fixture-token" } },
        { provide: PlaidService, useValue: {} },
        { provide: SyncService, useValue: { readPages: pages } },
        { provide: InvestmentsSyncService, useValue: {} },
      ],
    }).compile();
    const app = module.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
    try {
      app.setGlobalPrefix("api");
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
      const server = app.getHttpServer() as import("node:http").Server;
      // Reserve an ephemeral port before installing the existing Host/Origin gate.
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address() as import("node:net").AddressInfo;
      applyLocalRoutes(app, address.port, "/fixture");
      await app.init();
      const origin = "http://127.0.0.1:" + address.port;
      const post = (operation: string, value: object, headers: Record<string, string> = {}) =>
        fetch(origin + "/api/local/iphone-sync/" + operation, {
          method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(value),
        });
      expect((await post("pair-code", {}, { Authorization: desktop })).status).toBe(403);
      const grant = await post("pair-code", {}, { Origin: origin, Authorization: desktop });
      expect(grant.status).toBe(201);
      const { code } = await grant.json() as { code: string };
      expect((await post("redeem", { code }, { Origin: "https://fixture.invalid" })).status).toBe(403);
      const redeemed = await post("redeem", { code });
      expect(redeemed.status).toBe(201);
      const { token } = await redeemed.json() as { token: string };
      const changes = await post("changes", { accountId: pin.id }, { Authorization: "Bearer " + token });
      expect(changes.status).toBe(200);
      expect(await changes.json()).toMatchObject({ state: "ready", cursor: "next" });
      expect((await post("investments", { accountId: pin.id })).status).toBe(401);
    } finally {
      await app.close();
    }
  });
});
