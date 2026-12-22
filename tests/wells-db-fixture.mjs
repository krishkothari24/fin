// Called by the disposable encrypted trial test after the browser has
// already saved two checking statement periods and one quiet savings month.
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readWellsBatch } from "../scripts/statement-batch.mjs";
import { wellsPdf } from "./wells-statement-fixture.mjs";

export async function checkOfflineWells(api, runtime, userId, year) {
  const { importStatementBatch } = api("./dist/local/statement-import");
  const files = [false, true].map((may) => {
    const pdf = wellsPdf(year, may, undefined, undefined, may);
    const path = join(process.env.FIN_LOCAL_DIR, pdf.name);
    writeFileSync(path, pdf.buffer, { flag: "wx", mode: 0o600 });
    return path;
  });
  let batch;
  try {
    batch = await readWellsBatch(files);
  } finally {
    files.forEach((file) => rmSync(file));
  }
  const run = (input, apply = false, fillCloses = false) =>
    importStatementBatch(runtime, userId, input, { apply, fillCloses });
  const [checking, savings] = batch;
  const preview = await run(batch);
  assert.equal(preview[0].alreadyImported, 4);
  assert.equal(preview[0].eligible, 0);
  assert.equal(preview[1].eligible, 3);
  assert.equal(preview[1].balances.missing.length, 2);
  assert.equal((await run([{ ...checking, suffix: "7777" }], true))[0].status, "unmatched");
  assert.equal((await run([{ ...checking, subtype: "savings" }], true))[0].status, "ambiguous");
  const wrong = structuredClone(checking);
  wrong.closes[0].closing++;
  await assert.rejects(run([savings, wrong], true, true));
  assert.deepEqual(await run(batch), preview);
  // A partial upload includes one day only. The rerun must keep it intact.
  const partial = structuredClone(savings);
  partial.csv = partial.csv.split("\n").slice(0, 2).join("\n");
  partial.count = partial.periods[1].entries = 1;
  partial.closes[1].closing = 91000;
  const first = await run([partial], true);
  assert.equal(first[0].added, 1);
  const saved = await run(batch, true, true);
  assert.deepEqual(
    saved.map((a) => [a.status, a.added, a.missing, a.balances.matched]),
    [
      ["verified", 0, 0, 2],
      ["verified", 2, 0, 2],
    ],
  );
  assert.equal((await run([partial], true, true))[0].status, "check-balances");
  const repeat = await run(batch, true, true);
  assert.deepEqual(
    repeat.map((a) => [a.added, a.balances.added, a.alreadyImported]),
    [
      [0, 0, 4],
      [0, 0, 3],
    ],
  );
  assert.doesNotMatch(JSON.stringify(repeat), /1122|8999|Interest|Cafe|90600|history:/);
  console.log(
    "Verified offline Wells import, partial upload, duplicate purchases, balance conflicts, rollback and replay.",
  );
}
