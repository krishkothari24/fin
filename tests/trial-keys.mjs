import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  linkSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { chooseTrialKeys } from "../scripts/plaid-trial.mjs";
import { readLocalPlaid } from "../scripts/local-plaid.mjs";

export async function checkTrialKeys(root) {
  // The caller supplies a fresh encrypted fixture. Never open the real vault.
  assert.match(root, /\/fin-trial-[a-zA-Z0-9]+\/vault\/workspace$/);
  const dir = mkdtempSync(resolve(root, "key-test-"));
  const file = resolve(dir, ".env.local");
  const id = randomUUID(),
    secret = randomUUID(),
    next = randomUUID();
  const choose = async (...args) =>
    chooseTrialKeys(dir, async () => {
      if (!args.length) throw Error("Unexpected credential prompt");
      return args.shift();
    });
  try {
    await choose("once", id, secret);
    assert.equal(existsSync(file), false);
    await choose("production", id, secret);
    assert.equal(existsSync(file), false);
    assert.equal(await choose("typo", "cancel"), undefined);
    assert.equal(existsSync(file), false);
    await choose("", "typo", " SAVE ", id, secret);
    assert.equal(lstatSync(file).mode & 0o777, 0o600);
    assert.ok(!process.env.PLAID_CLIENT_ID && !process.env.PLAID_SECRET);
    assert.throws(() => readLocalPlaid(dir));
    const saved = await choose("");
    assert.ok(
      saved.PLAID_CLIENT_ID === id && saved.PLAID_SECRET === secret && saved.PLAID_ENV === "production",
    );
    assert.ok((await choose("once", id, next)).PLAID_SECRET === next);
    assert.ok((await choose("")).PLAID_SECRET === secret);
    // Running out of input at the retry prompt leaves the existing pair untouched.
    await assert.rejects(choose("replace", id, "invalid"), /Unexpected credential prompt/);
    assert.ok((await choose("")).PLAID_SECRET === secret);
    await choose("replace", id, "invalid", id, next);
    assert.ok((await choose("")).PLAID_SECRET === next);
    chmodSync(file, 0o644);
    await assert.rejects(choose(""));
    chmodSync(file, 0o600);
    const alias = resolve(dir, "alias");
    linkSync(file, alias);
    await assert.rejects(choose(""));
    unlinkSync(alias);
    for (const extra of ["PLAID_ENV=sandbox", "PLAID_SECRET=" + secret, "OTHER=unknown"]) {
      writeFileSync(
        file,
        "PLAID_ENV=production\nPLAID_CLIENT_ID=" + id + "\nPLAID_SECRET=" + next + "\n" + extra + "\n",
      );
      await assert.rejects(choose(""));
    }
    writeFileSync(file, "PLAID_ENV=sandbox\nPLAID_CLIENT_ID=" + id + "\nPLAID_SECRET=" + next + "\n");
    await assert.rejects(choose(""));
    await choose("replace", id, next);
    assert.equal(await choose("forget"), undefined);
    assert.equal(existsSync(file), false);
    writeFileSync(alias, "test", { mode: 0o600 });
    symlinkSync(alias, file);
    await assert.rejects(choose(""));
    await assert.rejects(choose("replace", id, next));
    assert.ok(existsSync(alias));
    console.log(
      "Verified encrypted-vault key save, reuse, rotation, one-time override, removal and unsafe file rejection.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
