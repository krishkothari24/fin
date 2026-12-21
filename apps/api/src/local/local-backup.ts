import {
  Controller,
  ConflictException,
  Get,
  NotFoundException,
  Post,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { execFile } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { LocalBackupStatus } from "@fin/shared";
import { CurrentUser } from "../auth/current-user.decorator";
import { SkipUserContext } from "../auth/skip-user-context.decorator";
import type { AuthUser } from "../auth/supabase-jwt.guard";
import { PERSONAL_ID } from "./identity";

const launcher = resolve(__dirname, "../../../../scripts/local-backup.mjs");
const exec = promisify(execFile);

export function lastBackup(home: string): LocalBackupStatus["last"] {
  try {
    const marker = resolve(home, "verified-backup.json");
    const file = lstatSync(marker);
    if (!file.isFile() || file.size > 1024) return null;
    const { filename, verifiedAt, bytes, modified } = JSON.parse(readFileSync(marker, "utf8"));
    if (
      typeof filename !== "string" ||
      !/^fin-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.finbackup$/.test(filename) ||
      typeof verifiedAt !== "string" ||
      new Date(verifiedAt).toISOString() !== verifiedAt
    )
      return null;
    const archive = lstatSync(resolve(home, "backups", filename));
    if (!archive.isFile() || archive.size !== bytes || archive.mtimeMs !== modified) return null;
    return { filename, verifiedAt, bytes };
  } catch {
    return null;
  }
}

@Controller("local/backup")
@SkipUserContext()
export class LocalBackupController {
  private running = false;
  private lastStarted = 0;
  constructor(private readonly config: ConfigService) {}

  private home(user: AuthUser) {
    const home = this.config.get<string>("FIN_LOCAL_DIR");
    if (!home || user.id !== PERSONAL_ID || user.localTrial || this.config.get("NODE_ENV") === "production")
      throw new NotFoundException();
    const testing = this.config.get("NODE_ENV") === "test";
    if (
      testing ? !/\/fin-test-[a-zA-Z0-9]+$/.test(home) : home !== resolve(__dirname, "../../../../.fin-local")
    )
      throw new NotFoundException();
    return home;
  }

  @Get()
  status(@CurrentUser() user: AuthUser): LocalBackupStatus {
    return { running: this.running, last: lastBackup(this.home(user)) };
  }

  // Server chooses every input. No download, key retrieval, restore, custom
  // paths or shell commands can be requested through the browser.
  @Post()
  async save(@CurrentUser() user: AuthUser): Promise<LocalBackupStatus> {
    const home = this.home(user);
    if (this.running) throw new ConflictException("A backup is in progress.");
    if (Date.now() - this.lastStarted < 60000)
      throw new ConflictException("Allow a minute between backup requests.");
    this.running = true;
    this.lastStarted = Date.now();
    try {
      const test = this.config.get("NODE_ENV") === "test";
      await exec(process.execPath, [launcher, test ? "backup-test" : "backup"], {
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NODE_ENV: test ? "test" : "development",
          FIN_LOCAL_DIR: home,
        },
        maxBuffer: 16384,
      });
      const last = lastBackup(home);
      if (!last) throw new Error("Missing backup confirmation");
      return { running: false, last };
    } catch {
      // A database command failure may include rows or credentials.
      throw new ServiceUnavailableException(
        "Could not verify the backup. Check free space and that port 55441 is available, then retry.",
      );
    } finally {
      this.running = false;
    }
  }
}
