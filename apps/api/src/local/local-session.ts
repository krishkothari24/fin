import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  Post,
  Put,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Throttle } from "@nestjs/throttler";
import { IsIn, IsOptional, IsString, Length } from "class-validator";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Public } from "../auth/public.decorator";
import { SkipUserContext } from "../auth/skip-user-context.decorator";
import type { AuthUser } from "../auth/supabase-jwt.guard";
import { AiDevice } from "./ai-device";
import { localPlaidUser, PERSONAL_ID, SAMPLE_ID } from "./identity";
import { trialIdleMs, trialLifetimeMs } from "@fin/shared";

type SessionEntry = {
  user: AuthUser;
  unlockId?: string;
  expiresAt: number;
  idleUntil?: number;
  timer?: NodeJS.Timeout;
};

class Credentials {
  @IsIn(["personal", "sample"]) workspace!: "personal" | "sample";
  @IsOptional() @IsString() @Length(12, 256) password?: string;
}

class PasswordChange {
  @IsString() @Length(12, 256) current!: string;
  @IsString() @Length(12, 256) next!: string;
}

const derive = (password: string, salt: string, legacy = false) =>
  new Promise<Buffer>((resolve, reject) => {
    // v2 uses the OWASP scrypt baseline. Read old verifiers with their original
    // work factor and upgrade them after a successful authentication.
    scrypt(
      password,
      salt,
      64,
      { N: legacy ? 16384 : 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });

async function verifier(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = await derive(password, salt);
  return ["v2", salt, hash.toString("hex")].join(".");
}

async function matches(password: string, record: string) {
  const parts = /^(v2\.)?([a-f0-9]{32})\.([a-f0-9]{128})$/.exec(record);
  if (!parts) throw new ServiceUnavailableException("Local password file is damaged. Check your backup.");
  return timingSafeEqual(await derive(password, parts[2], !parts[1]), Buffer.from(parts[3], "hex"));
}

function replaceVerifier(file: string, record: string) {
  const temp = file + "." + randomBytes(16).toString("hex");
  writeFileSync(temp, record, { flag: "wx", mode: 0o600, flush: true });
  try {
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

@Injectable()
export class LocalSessions implements OnModuleDestroy {
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly listeners = new Set<(token: string) => void>();
  private code?: { digest: Buffer; expiresAt: number };
  private checking = false;
  readonly ai: AiDevice;
  constructor(private readonly config: ConfigService) {
    this.ai = new AiDevice(
      config.get("NODE_ENV") === "production" ? undefined : config.get<string>("FIN_LOCAL_DIR"),
    );
    if (config.get("FIN_LOCAL_TRIAL")) this.replaceTrialCode(config.getOrThrow("FIN_TRIAL_CODE_HASH"));
  }
  // Only the trusted parent process can issue a replacement through IPC.
  // No browser endpoint can issue a code or return its digest.
  replaceTrialCode(hash: string) {
    if (!this.config.get("FIN_LOCAL_TRIAL") || !/^[0-9a-f]{64}$/.test(hash))
      throw new Error("Invalid trial code configuration.");
    this.code?.digest.fill(0);
    this.code = { digest: Buffer.from(hash, "hex"), expiresAt: Date.now() + 5 * 60_000 };
  }
  onRevoke(listener: (token: string) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  onModuleDestroy() {
    for (const token of this.sessions.keys()) this.close(token);
    this.code?.digest.fill(0);
    this.code = undefined;
    this.listeners.clear();
  }
  private close(token: string) {
    const session = this.sessions.get(token);
    if (!session) return;
    clearTimeout(session.timer);
    this.ai.detach(session.user);
    this.sessions.delete(token);
    if (session.user.localTrial && !this.sessions.size && process.connected)
      process.send?.({ trialLockAt: null }, () => {});
    for (const listener of this.listeners) listener(token);
  }
  // Only deliberate browser activity moves the idle deadline. Background
  // polling for an open Link or new account data must not keep a tab alive.
  private armTrial(token: string, session: SessionEntry) {
    clearTimeout(session.timer);
    const now = Date.now();
    session.idleUntil = Math.min(session.expiresAt, now + trialIdleMs);
    session.timer = setTimeout(() => this.close(token), session.idleUntil - now).unref();
    // No token, activity details or user information leave the API.
    if (process.connected) process.send?.({ trialLockAt: session.idleUntil }, () => {});
  }
  activity(token: string) {
    if (!this.resolve(token).localTrial) throw new NotFoundException();
    this.armTrial(token, this.sessions.get(token)!);
  }

  // A private launcher job borrows the current sign-in. It cannot extend the
  // idle deadline, survive a lock or transfer to a replacement session.
  trialLease(expected?: string | AuthUser) {
    const token = this.sessions.keys().next().value;
    if (!token || this.sessions.size !== 1) throw new UnauthorizedException();
    const user = this.resolve(token);
    if (user.localTrial !== "guided" || user.localPlaid !== "production") throw new UnauthorizedException();
    // An independent identifier lets queued work check the original unlock
    // without placing the browser's bearer token in a job or in the database.
    const unlockId = this.sessions.get(token)?.unlockId;
    if (!unlockId || (expected !== undefined && expected !== unlockId && expected !== user))
      throw new UnauthorizedException();
    return {
      userId: user.id,
      unlockId,
      assertActive: () => {
        this.resolve(token);
      },
    };
  }

  get file() {
    const dir = this.config.get<string>("FIN_LOCAL_DIR");
    if (!dir || this.config.get("NODE_ENV") === "production") throw new NotFoundException();
    return join(dir, "personal.scrypt");
  }

  // A single local workspace only has one credential. Serialize expensive
  // checks and atomic changes so in-flight logins cannot revive an old key.
  private async withCredential<T>(callback: (path: string) => Promise<T>) {
    const file = this.file;
    if (this.checking)
      throw new ConflictException("Another login or password change is in progress. Try again.");
    this.checking = true;
    try {
      return await callback(file);
    } finally {
      this.checking = false;
    }
  }

  async signIn({ workspace, password }: Credentials) {
    const file = this.file;
    const trial = this.config.get<AuthUser["localTrial"]>("FIN_LOCAL_TRIAL");
    if (trial) {
      // A random launch code is displayed only on the private terminal. No
      // first-run claim, sample login, stored verifier or AI binding here.
      const digest = createHash("sha256")
        .update(password ?? "")
        .digest();
      if (
        workspace !== "personal" ||
        !password ||
        !this.code ||
        this.code.expiresAt <= Date.now() ||
        !timingSafeEqual(digest, this.code.digest)
      )
        throw new UnauthorizedException(
          "Use a fresh code. Press Return in the Fin Terminal window to get one.",
        );
      this.code.digest.fill(0);
      this.code = undefined;
      if (process.connected) process.send?.("fin-trial-unlocked", () => {});
      for (const token of this.sessions.keys()) this.close(token);
      return this.issue({ id: PERSONAL_ID, email: "Personal", localPlaid: "production", localTrial: trial });
    }
    if (workspace === "sample") return this.issue({ id: SAMPLE_ID, email: "Sample data" });
    if (!password) throw new UnauthorizedException("Enter your personal password.");
    return this.withCredential(async () => {
      if (existsSync(file)) {
        const saved = readFileSync(file, "utf8");
        if (!(await matches(password, saved))) throw new UnauthorizedException("Incorrect password.");
        if (!saved.startsWith("v2.")) replaceVerifier(file, await verifier(password));
      } else {
        writeFileSync(file, await verifier(password), { flag: "wx", mode: 0o600, flush: true });
      }
      const localPlaid = this.config.get<AuthUser["localPlaid"]>("FIN_LOCAL_PLAID");
      const user = { id: localPlaidUser(localPlaid) ?? PERSONAL_ID, email: "Personal", localPlaid };
      if (user.id !== PERSONAL_ID) return this.issue(user);
      // Independent scrypt domain. The login verifier cannot decrypt AI settings.
      const salt = readFileSync(file, "utf8").split(".")[1];
      const key = await derive(password, "fin/device-ai/v1/" + salt);
      const session = this.issue(user);
      this.ai.attach(user, key.subarray(0, 32), salt, session.expiresAt);
      return session;
    });
  }

  private issue(user: AuthUser) {
    const token = randomBytes(32).toString("hex");
    const expiresAt = Date.now() + (user.localTrial ? trialLifetimeMs : 12 * 3600000);
    for (const [id, session] of this.sessions) if (session.expiresAt <= Date.now()) this.close(id);
    const entry = { user, expiresAt, unlockId: user.localTrial ? randomUUID() : undefined };
    this.sessions.set(token, entry);
    if (user.localTrial) this.armTrial(token, entry);
    return { user, token, expiresAt };
  }

  resolve(token: string) {
    const session = this.sessions.get(token);
    if (
      !session ||
      (session.idleUntil ?? session.expiresAt) <= Date.now() ||
      session.expiresAt <= Date.now()
    ) {
      this.close(token);
      throw new UnauthorizedException("Local session expired.");
    }
    return session.user;
  }

  revoke(token: string) {
    if (!this.config.get("FIN_LOCAL_DIR")) throw new NotFoundException();
    this.close(token);
  }

  async changePassword(token: string, { current, next }: PasswordChange) {
    if (this.config.get("FIN_LOCAL_TRIAL")) throw new NotFoundException();
    return this.withCredential(async (file) => {
      if (this.resolve(token).id === SAMPLE_ID)
        throw new ForbiddenException("Unlock the personal workspace first.");
      if (!(await matches(current, readFileSync(file, "utf8"))))
        throw new BadRequestException("The current password is incorrect.");
      if (current === next) throw new BadRequestException("Choose a different new password.");
      const saved = await verifier(next);
      const currentSalt = readFileSync(file, "utf8").split(".")[1];
      const salt = saved.split(".")[1];
      // Personal and sandbox share the workspace password. Rotation never
      // exposes the personal provider key to either API caller.
      const previousKey = await derive(current, "fin/device-ai/v1/" + currentSalt);
      const nextKey = await derive(next, "fin/device-ai/v1/" + salt);
      this.resolve(token);
      this.ai.rotate(previousKey.subarray(0, 32), currentSalt, nextKey.subarray(0, 32), salt, () =>
        replaceVerifier(file, saved),
      );
      for (const [id, session] of this.sessions) if (session.user.id !== SAMPLE_ID) this.close(id);
    });
  }
}

@Controller("local")
@SkipUserContext()
export class LocalSessionController {
  constructor(
    private readonly sessions: LocalSessions,
    private readonly config: ConfigService,
  ) {}
  @Public()
  @Get("status")
  status() {
    const localTrial = this.config.get("FIN_LOCAL_TRIAL");
    return {
      initialized: !!localTrial || existsSync(this.sessions.file),
      localPlaid: this.config.get("FIN_LOCAL_PLAID"),
      localTrial,
    };
  }

  @Public()
  @Post("session")
  @Throttle({ default: { limit: 12, ttl: 60000 } })
  signIn(@Body() body: Credentials) {
    return this.sessions.signIn(body);
  }

  @Post("lock")
  @HttpCode(204)
  lock(@Headers("authorization") header: string) {
    this.sessions.revoke(header.slice(7));
  }

  @Post("activity")
  @HttpCode(204)
  @Throttle({ default: { limit: 12, ttl: 60000 } })
  activity(@Headers("authorization") header: string) {
    this.sessions.activity(header.slice(7));
  }

  @Put("password")
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  password(@Headers("authorization") header: string, @Body() body: PasswordChange) {
    return this.sessions.changePassword(header.slice(7), body);
  }
}
