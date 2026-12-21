import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { AiDeviceStatus, AiRoute } from "@fin/shared";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { AuthUser } from "../auth/supabase-jwt.guard";
import { seal, open } from "../crypto/crypto.service";
import { PERSONAL_ID } from "./identity";

export const modeSchema = z.enum(["local", "auto", "luna", "terra", "sol"]);
export const routeSchema = z
  .object({ version: z.string().regex(/^[a-f0-9]{32}$/), mode: modeSchema })
  .strict();
const apiKey = z
  .string()
  .trim()
  .regex(/^sk-(?!admin-)[a-zA-Z0-9_-]{20,512}$/);
const settings = z
  .object({
    mode: modeSchema,
    shareMetrics: z.boolean(),
    monthlyBudgetCents: z.int().min(1).max(50000),
    version: z.string().regex(/^[a-f0-9]{32}$/),
    apiKey,
  })
  .strict();
const changes = settings
  .extend({ apiKey: apiKey.optional(), version: z.string().max(32), remember: z.boolean() })
  .strict();
type Settings = z.infer<typeof settings>;
type Binding = { key: Buffer; file: string; temporary?: Settings; expires: number; timer: NodeJS.Timeout };
const ledger = z
  .object({
    month: z.string().regex(/^\d{4}-\d\d$/),
    calls: z.int().nonnegative(),
    spent: z.int().nonnegative(),
    pending: z.int().nonnegative(),
  })
  .strict();
export type Meter = z.infer<typeof ledger>;
export function dollars(nanos: number) {
  return (nanos / 1e9).toFixed(9).replace(/0{1,7}$/, "");
}
export function usageMonth() {
  return new Date().toISOString().slice(0, 7);
}
const storageError = () =>
  new ServiceUnavailableException("Check the private AI settings and file permissions.");
function readPrivate(file: string) {
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > 8192 || st.mode & 0o077 || st.uid !== process.getuid?.())
      throw storageError();
    return readFileSync(fd, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw storageError();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function writePrivate(file: string, value: string) {
  const tmp = file + "." + randomBytes(12).toString("hex");
  try {
    writeFileSync(tmp, value, { mode: 0o600, flag: "wx", flush: true });
    renameSync(tmp, file);
  } catch {
    throw storageError();
  } finally {
    rmSync(tmp, { force: true });
  }
}

// The authenticated identity object is issued by LocalSessions and never
// hydrated from a request body. A hosted JWT or the public sample cannot
// create a binding even if a caller knows the fixed personal UUID.
export class AiDevice {
  private readonly bindings = new Map<AuthUser, Binding>();
  constructor(private readonly home?: string) {}
  attach(user: AuthUser, key: Buffer, salt: string, expires: number) {
    if (!this.home || user.id !== PERSONAL_ID || !/^[a-f0-9]{32}$/.test(salt) || key.length !== 32)
      throw new NotFoundException();
    const timer = setTimeout(() => this.detach(user), Math.max(0, expires - Date.now()));
    timer.unref();
    this.bindings.set(user, { key, file: join(this.home, "ai-" + salt + ".enc"), expires, timer });
  }
  detach(user: AuthUser) {
    const binding = this.bindings.get(user);
    if (!binding) return;
    clearTimeout(binding.timer);
    binding.key.fill(0);
    binding.temporary = undefined;
    this.bindings.delete(user);
  }
  private binding(user: AuthUser) {
    const b = this.bindings.get(user);
    if (!b || b.expires <= Date.now()) {
      this.detach(user);
      throw new NotFoundException();
    }
    return b;
  }
  private persisted(b: Pick<Binding, "key" | "file">) {
    const raw = readPrivate(b.file);
    if (raw === undefined) return;
    return settings.parse(JSON.parse(open(b.key, raw)));
  }
  private config(b: Binding) {
    return b.temporary ?? this.persisted(b);
  }
  // Write the newly wrapped key before updating the password verifier.
  // A failure before the verifier changes leaves the old file usable.
  rotate(currentKey: Buffer, currentSalt: string, nextKey: Buffer, nextSalt: string, replace: () => void) {
    if (!this.home || ![currentSalt, nextSalt].every((s) => /^[a-f0-9]{32}$/.test(s)))
      throw new NotFoundException();
    const b = { key: currentKey, file: join(this.home, "ai-" + currentSalt + ".enc") };
    const next = join(this.home, "ai-" + nextSalt + ".enc");
    try {
      const old = this.persisted(b);
      if (old)
        writePrivate(
          next,
          seal(nextKey, JSON.stringify({ ...old, version: randomBytes(16).toString("hex") })),
        );
    } catch {
      throw new BadRequestException(
        "Remove the unreadable AI key in Settings before changing your password.",
      );
    } finally {
      currentKey.fill(0);
      nextKey.fill(0);
    }
    try {
      replace();
    } catch (e) {
      rmSync(next, { force: true });
      throw e;
    }
    rmSync(b.file, { force: true });
  }
  private get usageFile() {
    return join(this.home!, "ai-usage.json");
  }
  private meter(): Meter {
    const month = usageMonth();
    const s = readPrivate(this.usageFile);
    if (s !== undefined) {
      try {
        const used = ledger.parse(JSON.parse(s));
        if (used.month === month) return used;
      } catch {
        throw storageError();
      }
    }
    return { month, calls: 0, spent: 0, pending: 0 };
  }
  status(user: AuthUser): AiDeviceStatus {
    const b = this.binding(user);
    const meter = this.meter();
    let state: Settings | undefined,
      credential: AiDeviceStatus["credential"] = "none";
    try {
      state = this.config(b);
      if (state) credential = b.temporary ? "session" : "device";
    } catch {
      credential = "unreadable";
    }
    return {
      mode: state?.mode ?? "local",
      version: state?.version ?? "",
      credential,
      shareMetrics: state?.shareMetrics ?? false,
      monthlyBudgetCents: state?.monthlyBudgetCents ?? 200,
      usage: {
        month: meter.month,
        calls: meter.calls,
        estimatedUsd: dollars(meter.spent),
        reservedUsd: dollars(meter.pending),
      },
    };
  }
  save(user: AuthUser, body: unknown): AiDeviceStatus {
    const b = this.binding(user);
    const input = changes.safeParse(body);
    if (!input.success)
      throw new BadRequestException("Check your project API key, routing mode and spending limit.");
    const { remember, version, ...patch } = input.data;
    const status = this.status(user);
    if (status.credential === "unreadable")
      throw new BadRequestException("Remove the unreadable local key before adding another.");
    if (version !== status.version)
      throw new ConflictException("AI settings changed. Refresh before saving.");
    const key = patch.apiKey ?? this.config(b)?.apiKey;
    if (!key) throw new BadRequestException("Enter your own OpenAI project API key.");
    const next: Settings = { ...patch, apiKey: key, version: randomBytes(16).toString("hex") };
    if (remember) {
      writePrivate(b.file, seal(b.key, JSON.stringify(next)));
      b.temporary = undefined;
    } else {
      rmSync(b.file, { force: true });
      b.temporary = next;
    }
    return this.status(user);
  }
  clear(user: AuthUser): AiDeviceStatus {
    const b = this.binding(user);
    rmSync(b.file, { force: true });
    for (const other of this.bindings.values()) other.temporary = undefined;
    return this.status(user);
  }
  checkKey(user: AuthUser) {
    const b = this.binding(user);
    let key: string | undefined;
    try {
      key = this.config(b)?.apiKey;
    } catch {
      throw storageError();
    }
    if (!key) throw new BadRequestException("Save a personal project key first.");
    return key;
  }
  authorize(user: AuthUser, route?: AiRoute) {
    if (!route || route.mode === "local") return;
    const b = this.binding(user);
    const s = this.config(b);
    if (
      !s ||
      s.mode === "local" ||
      s.version !== route.version ||
      (s.mode !== route.mode && s.mode !== "auto")
    )
      return;
    return { mode: route.mode, shareMetrics: s.shareMetrics };
  }
  // Fin runs one local API process. Synchronous read/modify/rename gives
  // overlapping requests a single reservation point before any network IO.
  reserve(user: AuthUser, route: AiRoute, nanos: number) {
    if (!this.authorize(user, route)) return;
    const config = this.config(this.binding(user))!;
    const meter = this.meter();
    if (
      !Number.isSafeInteger(nanos) ||
      nanos <= 0 ||
      meter.spent + meter.pending + nanos > config.monthlyBudgetCents * 1e7
    )
      return;
    writePrivate(
      this.usageFile,
      JSON.stringify({ ...meter, calls: meter.calls + 1, pending: meter.pending + nanos }),
    );
    let open = true;
    return {
      key: config.apiKey,
      settle: (cost: number) => {
        if (!open || cost < 0 || !Number.isSafeInteger(cost)) return;
        const latest = this.meter();
        if (latest.month !== meter.month) return;
        if (latest.pending < nanos) throw storageError();
        writePrivate(
          this.usageFile,
          JSON.stringify({ ...latest, pending: latest.pending - nanos, spent: latest.spent + cost }),
        );
        open = false;
      },
    };
  }
}
