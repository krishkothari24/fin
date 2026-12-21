import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastBackup } from "./local-backup";

describe("Local restore verification metadata", () => {
  let home: string;
  const filename = "fin-2026-12-18T10-55-47.201Z.finbackup";
  const verifiedAt = "2026-12-18T10:55:49.000Z";
  const save = (data: object) => writeFileSync(join(home, "verified-backup.json"), JSON.stringify(data));
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "fin-marker-"));
    mkdirSync(join(home, "backups"));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("returns only public metadata while the verified file is still present and unchanged", () => {
    const path = join(home, "backups", filename);
    writeFileSync(path, "test");
    save({ filename, verifiedAt, bytes: 4, modified: lstatSync(path).mtimeMs, extra: "never send" });
    expect(lastBackup(home)).toStrictEqual({ filename, verifiedAt, bytes: 4 });
    appendFileSync(path, "change");
    expect(lastBackup(home)).toBeNull();
    rmSync(path);
    expect(lastBackup(home)).toBeNull();
  });

  it("ignores missing, malformed, or out-of-directory records", () => {
    expect(lastBackup(home)).toBeNull();
    writeFileSync(join(home, "verified-backup.json"), "incomplete");
    expect(lastBackup(home)).toBeNull();
    const path = join(home, filename);
    writeFileSync(path, "test");
    save({ filename: "../" + filename, verifiedAt, bytes: 4, modified: lstatSync(path).mtimeMs });
    expect(lastBackup(home)).toBeNull();
  });
});
