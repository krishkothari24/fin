import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readWellsBatch, describeStatementBatch, statementArguments } from "../scripts/statement-batch.mjs";
import { wellsPdf } from "./wells-statement-fixture.mjs";

test("offline statements keep combined sections separate and verify both table layouts", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "fin-synthetic-pdfs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (name, bytes) => {
    const path = join(root, name + ".pdf");
    writeFileSync(path, bytes);
    return path;
  };
  const april = file("a", wellsPdf(2025).buffer);
  const may = file("b", wellsPdf(2025, true, undefined, undefined, true).buffer);
  const batch = await readWellsBatch([may, april]);
  assert.deepEqual(
    describeStatementBatch(batch).map((b) => [b.subtype, b.statements, b.transactions, b.gaps]),
    [
      ["checking", 2, 4, 0],
      ["savings", 2, 3, 0],
    ],
  );
  assert.deepEqual(
    batch[1].closes.map((c) => c.closing),
    [90000, 90600],
  );
  assert.equal(batch[1].csv.split("Two identical purchases").length, 3);
  assert.match(batch[1].csv, /Interest",10\.00/);
  assert.doesNotMatch(JSON.stringify(batch), /12345001122|12345678999|Private continuation|1111111111/);
  assert.doesNotMatch(JSON.stringify(describeStatementBatch(batch)), /1122|8999|Interest|Cafe|90600/);
  const bad = file("bad", wellsPdf(2025, false, undefined, "99.00").buffer);
  const corrupt = file(
    "wrong-heading",
    Buffer.from(
      wellsPdf(2025, true, undefined, undefined, true).buffer.toString().replace("Subtra)", "Zubtra)"),
    ),
  );
  const link = join(root, "link.pdf");
  symlinkSync(april, link);
  for (const group of [[bad], [corrupt], [may, may], [link], [file("locked", "%PDF-unreadable")]]) {
    await assert.rejects(readWellsBatch(group), /Could not verify statement/);
  }
  for (const group of [[], ["--stop"], Array(27).fill(april)]) await assert.rejects(readWellsBatch(group));
});

test("the CLI previews by default, never upgrades a check or accepts launcher switches", () => {
  assert.deepEqual(statementArguments(["a.pdf"]).options, { apply: false, fillCloses: false });
  for (const flags of [
    ["--stop"],
    ["--test"],
    ["--check", "--apply"],
    ["--fill-closes"],
    ["--apply", "--apply"],
    ["--receipt", "file"],
  ])
    assert.throws(() => statementArguments(flags));
});
