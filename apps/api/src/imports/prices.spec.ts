import { Prisma } from "@prisma/client";
import { priceLots, readPrices } from "./prices";
const D = Prisma.Decimal;
it("accepts one exact USD quote per ticker", () => {
  expect(
    [...readPrices("Ticker,Close\nabc,12.345678\nBRK.B,$455.30")].map(([s, p]) => [s, p.toFixed()]),
  ).toEqual([
    ["ABC", "12.345678"],
    ["BRK.B", "455.3"],
  ]);
});
it.each(["abc,5\nABC,6", "ABC,", "CASH,10", "ABC,-10", "ABC,1.0000001", "AAA,0", "A,8,9", "A,NaN"])(
  "refuses an unsafe price file %#",
  (row) => expect(() => readPrices("Symbol,Price\n" + row)).toThrow(),
);
it("rounds by lot and retains all fractional shares, holding dates and unknown basis", () => {
  const lots = [
    { quantity: "0.33333333", value: "1", basis: "2.50", short: false, acquired: "2022-02-01" },
    { quantity: "0.33333333", value: "1", basis: null, short: false, acquired: null },
  ];
  const result = priceLots(lots, new D("0.66666666"), new D(2), new D("10"), "2026-02-13");
  expect(result.value.toFixed()).toBe("6.6666");
  expect(result.lots).toEqual(lots.map((l) => ({ ...l, value: "3.3333" })));
  expect(() => priceLots(lots, new D(1), new D(2), new D(10), "2026-02-13")).toThrow();
  expect(() => priceLots(lots, new D("0.66666666"), new D(2), new D(10), "2021-02-13")).toThrow();
});
