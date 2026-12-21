import { publicProgress, resultStatus } from "./product-status";
const now = Date.parse("2026-12-01T12:00:00Z");
it("retries pending product reads on a bounded schedule", () => {
  for (const pending of [{ pending: true }, { skipped: "PRODUCT_NOT_READY" }]) {
    expect([0, 1, 2, 3].map((i) => resultStatus(pending, i).delay)).toEqual([5, 30, 120, 300]);
    expect(resultStatus(pending, 4)).toEqual({ state: "partial" });
  }
});
it("does not retry unavailable products or completed syncs", () => {
  expect(resultStatus({ skipped: "NO_ACCOUNTS" }, 0)).toEqual({ state: "unavailable" });
  expect(resultStatus({ accounts: 1 }, 0)).toEqual({ state: "current" });
});
it("exposes only known products, status and normalized time", () => {
  const entry = { state: "waiting", checkedAt: new Date(now).toISOString(), marker: "internal" };
  expect(
    publicProgress({ transactions: entry, unknown: entry, recurring: { state: "unknown" } }, now),
  ).toEqual([{ product: "transactions", state: "waiting", checkedAt: entry.checkedAt }]);
  expect(publicProgress({ investments: entry }, now + 21 * 60000)[0].state).toBe("partial");
});
