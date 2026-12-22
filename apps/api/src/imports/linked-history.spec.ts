import { historyWindow, today } from "../calendar";
import { includeBoundaryPeriod, statementRange } from "./linked-history";

describe("rolling two-year history", () => {
  it("keeps the first reconciled statement whole without opening the protected range or older CSVs", () => {
    const range = { start: "2024-12-21", end: "2026-11-19" };
    const december = { start: "2024-12-01", end: "2024-12-31" };
    const earlier = { start: "2024-11-01", end: "2024-11-30" };
    expect(includeBoundaryPeriod(range, [earlier, december])).toEqual({ ...range, start: december.start });
    expect(includeBoundaryPeriod(range, [earlier])).toEqual(range);
    expect(includeBoundaryPeriod(range)).toEqual(range);
    const protectedRange = { ...range, end: "2024-12-20" };
    expect(includeBoundaryPeriod(protectedRange, [december])).toEqual(protectedRange);
  });
  it("uses a calendar anniversary, including leap years and local midnight", () => {
    expect(historyWindow("2026-12-20")).toEqual({ start: "2024-12-20", end: "2026-12-20" });
    expect(historyWindow("2024-02-29").start).toBe("2022-02-28");
    expect(historyWindow("2025-03-01").start).toBe("2023-03-01");
    expect(historyWindow(today(new Date("2026-01-01T01:00:00Z"))).start).toBe("2023-12-31");
  });
  it("protects legacy windows and respects earlier provider data", () => {
    const created = new Date("2026-12-20T12:00:00Z");
    const boundary = (first: Date | null) => statementRange(created, null, first, "2026-12-20");
    expect(boundary(null)).toEqual({ start: "2024-12-20", end: "2026-11-19" });
    expect(boundary(new Date("2026-12-14")).end).toBe("2026-11-19");
    expect(boundary(new Date("2026-11-01")).end).toBe("2026-10-31");
    const fresh = statementRange(created, 730, null, "2026-12-20");
    expect(fresh.end < fresh.start).toBe(true);
  });
});
