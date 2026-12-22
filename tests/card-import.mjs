import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCapitalOneBatch, describeStatementBatch } from "../scripts/statement-batch.mjs";
import { cardPdf, cardCsv } from "./card-fixture.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "fin-synthetic-card-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let n = 0;
  return (file) => {
    const path = join(root, String(n++) + "-" + file.name);
    writeFileSync(path, file.buffer);
    return path;
  };
}
test("card cycles reconcile with exact CSV multiplicity, refunds, fees and previous-year purchases", async (t) => {
  const write = fixture(t);
  const a = write(cardPdf(2025)),
    b = write(cardPdf(2025, { second: true })),
    csv = write(cardCsv(2025));
  const batch = await readCapitalOneBatch([b, csv, a]);
  const [combined] = batch;
  assert.deepEqual(describeStatementBatch(batch), [
    {
      subtype: "credit card",
      statements: 2,
      start: "2024-12-15",
      end: "2025-02-14",
      transactions: 10,
      gaps: 0,
      matched: 3,
      pdfOnly: 7,
      csvOnly: 0,
    },
  ]);
  assert.deepEqual(
    combined.closes.map((c) => c.closing),
    [4100, 4200],
  );
  assert.equal(
    combined.csv.split("\n").filter((s) => s.includes('2024-12-31,2025-01-02,"Cafe, Place","Dining",5.00,'))
      .length,
    2,
  );
  assert.match(combined.csv, /"CREDIT_CARD_PAYMENT",,10.00/);
  assert.match(combined.csv, /"BANK_FEES",2.00,/);
  assert.match(combined.csv, /"Returned goods","",,1.00/);
  assert.doesNotMatch(combined.csv, /1234|999999999|Private|Person|%PDF/);
  assert.doesNotMatch(JSON.stringify(describeStatementBatch(batch)), /1234|Cafe|4100/);
  const [only] = await readCapitalOneBatch([a]);
  assert.equal(only.count, 5);
  assert.equal(only.sourceCounts, undefined);
  const [extra] = await readCapitalOneBatch([a, write(cardCsv(2025, { extend: true }))]);
  assert.deepEqual(extra.sourceCounts, { matched: 3, pdfOnly: 2, csvOnly: 1 });
  assert.equal(extra.count, 6);
  assert.equal(extra.periods[0].entries, 5);
});

test("card upload rejects mixed cards, bad amounts, discontinuity, overlap, overcounting and non-original files", async (t) => {
  const write = fixture(t);
  const a = write(cardPdf(2025)),
    csv = write(cardCsv(2025));
  const link = a + "-link.pdf";
  symlinkSync(a, link);
  for (const set of [
    [a, a],
    [link],
    [a, write(cardPdf(2025, { second: true, suffix: "4321" }))],
    [a, write(cardPdf(2025, { second: true, discontinuous: true }))],
    ...[{ wrong: true }, { broken: true }, { interest: true }, { wrongTable: true }].map((opts) => [
      write(cardPdf(2025, opts)),
    ]),
    ...[{ suffix: "4321" }, { cost: "4.00" }, { extra: true }].map((opts) => [a, write(cardCsv(2025, opts))]),
  ]) {
    await assert.rejects(readCapitalOneBatch(set), /Could not verify statement/);
  }
  for (const set of [[], [csv], [a, csv, csv], ["--stop"], [a, "random.txt"], Array(27).fill(a)])
    await assert.rejects(readCapitalOneBatch(set));
});
