import { gaps, readPeriods, updatePeriods, validatePeriods, within } from "./statement-periods";

const window = { start: "2024-02-17", end: "2024-04-02" };
const feb = { start: "2024-02-01", end: "2024-02-29" };
const march = { start: "2024-03-01", end: "2024-03-31" };
const entry = { key: "a", row: { date: "2024-03-20" } };
const saved = { plaidTransactionId: "a", date: new Date(entry.row.date) };
describe("Statement periods", () => {
  it("merges consecutive dates, clips the window and preserves exact missing days", () => {
    const merged = readPeriods([march, feb, march, { start: "2024-04-02", end: "2024-04-02" }], window);
    expect(merged).toEqual([
      { start: window.start, end: march.end },
      { start: window.end, end: window.end },
    ]);
    expect(gaps(window, merged)).toEqual([{ start: "2024-04-01", end: "2024-04-01" }]);
    expect(within([march], { start: "2024-04-01", end: "2024-02-01" })).toEqual([]);
    expect(
      readPeriods([null, {}, { start: "2024-02-30", end: march.end }, { start: 1, end: 2 }], window),
    ).toEqual([]);
  });
  it("only accepts ordered, disjoint periods with each transaction counted once", () => {
    const good = [
      { ...feb, entries: 0 },
      { ...march, entries: 1 },
    ];
    expect(() => validatePeriods(good, [entry.row], window.end)).not.toThrow();
    for (const periods of [
      good.slice(0, 1),
      good.slice().reverse(),
      [...good, good[1]],
      [{ ...march, entries: 2 }],
      [{ ...window, start: "2024-01-01", entries: 1 }],
      [{ ...march, end: "2024-04-03", entries: 1 }],
      [{ ...march, start: "2024-02-30", entries: 1 }],
    ])
      expect(() => validatePeriods(periods, [entry.row], window.end)).toThrow();
  });
  it("records quiet periods, exact duplicates and new matches, never conflicting days", () => {
    const eligible = within([feb, march], window);
    const result = updatePeriods(window, [], eligible, [entry], [], [entry]);
    expect(result).toEqual({
      next: [{ start: window.start, end: march.end }],
      addedDays: 44,
      conflictingPeriods: 0,
    });
    expect(updatePeriods(window, result.next, eligible, [entry], [saved], [])).toEqual({
      ...result,
      addedDays: 0,
    });
    for (const existing of [
      [],
      [{ ...saved, plaidTransactionId: "other" }],
      [saved, { ...saved, plaidTransactionId: "extra" }],
    ]) {
      expect(updatePeriods(window, [], eligible, [entry], existing, [])).toMatchObject({
        addedDays: 13,
        conflictingPeriods: 1,
      });
    }
  });
  it("removes a previously quiet day if a later CSV contains new activity", () => {
    const result = updatePeriods(window, [window], [], [entry], [], [entry]);
    expect(result.next).toEqual([
      { start: window.start, end: "2024-03-19" },
      { start: "2024-03-21", end: window.end },
    ]);
    expect(result.addedDays).toBe(0);
  });
});
