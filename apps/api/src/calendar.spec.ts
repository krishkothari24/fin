import { monthPeriod, monthOf, today, plusDays } from "./calendar";

it("uses a New York midnight even around daylight saving transitions", () => {
  expect(today(new Date("2026-03-08T04:59:59Z"))).toBe("2026-03-07");
  expect(today(new Date("2026-03-08T05:00:00Z"))).toBe("2026-03-08");
  expect(plusDays("2026-03-08", 1)).toBe("2026-03-09");
  expect(monthOf("2026-01-01", -1)).toBe("2025-12");
});
it("compares matching periods, clamping to leap days or the previous month end", () => {
  expect(monthPeriod("2024-03", "2024-03-30")).toEqual({
    start: "2024-03-01",
    end: "2024-03-30",
    prevStart: "2024-02-01",
    prevEnd: "2024-02-29",
  });
  expect(monthPeriod("2026-04", "2026-04-16").prevEnd).toBe("2026-03-16");
  expect(monthPeriod("2026-04", "2026-05-16").prevEnd).toBe("2026-03-31");
});
