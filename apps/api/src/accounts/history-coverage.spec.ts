import { historyWindow } from "../calendar";
import { monthCoverage } from "./history-coverage";

describe("Account history evidence", () => {
  it("includes the anniversary day, leap day and partial months without inventing activity", () => {
    const window = historyWindow("2026-02-17");
    const rows = monthCoverage(
      window,
      [],
      [
        { start: "2024-02-02", end: "2024-03-02" },
        { start: "2024-03-20", end: "2024-03-21" },
      ],
    );
    expect(rows).toHaveLength(25);
    expect(rows[0]).toMatchObject({
      start: "2024-02-17",
      end: "2024-02-29",
      posted: 0,
      statementDays: 13,
    });
    expect(rows[1].statementDays).toBe(4);
    expect(rows.at(-1)).toMatchObject({
      start: "2026-02-01",
      end: "2026-02-17",
      first: null,
      last: null,
      balances: 0,
      statementDays: 0,
    });
  });
  it("keeps pending, file, snapshot and statement evidence distinct", () => {
    const [march, april] = monthCoverage(
      { start: "2026-03-01", end: "2026-04-30" },
      [
        {
          month: "2026-03",
          accountId: "abc",
          posted: 3,
          imported: 2,
          pending: 1,
          first: "2026-03-10",
          last: "2026-03-11",
          balances: 1,
          firstBalance: "2026-03-31",
          lastBalance: "2026-03-31",
          lastBalanceValue: "0.0000",
        },
      ],
      [{ start: "2026-04-01", end: "2026-04-30" }],
      { date: "2026-02-28", value: "125.0000" },
    );
    expect(march).toMatchObject({
      posted: 3,
      pending: 1,
      imported: 2,
      balances: 1,
      statementDays: 0,
    });
    expect(april).toMatchObject({
      posted: 0,
      first: null,
      pending: 0,
      balances: 0,
      statementDays: 30,
    });
    expect(march.balance).toEqual({
      date: "2026-03-31",
      value: "0.0000",
      carriedForward: false,
    });
    expect(april.balance).toEqual({
      date: "2026-03-31",
      value: "0.0000",
      carriedForward: true,
    });
  });

  it("carries an earlier snapshot across the first month of the reporting window", () => {
    const [march] = monthCoverage({ start: "2026-03-15", end: "2026-03-31" }, [], [], {
      date: "2026-03-14",
      value: "125.0000",
    });
    expect(march.balance).toEqual({
      date: "2026-03-14",
      value: "125.0000",
      carriedForward: true,
    });
  });
});
