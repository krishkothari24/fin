import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const lockfile = fileURLToPath(new URL("../pnpm-lock.yaml", import.meta.url));
const unavailable = {
  exit: 2,
  message: "Dependency check unavailable. Run pnpm security:check again before relying on this result.",
};

// Only the aggregate advisory counts are suitable for launcher output. Never
// echo a registry response, package script, command environment or raw error.
export function auditSummary(output, status) {
  if (status !== 0 && status !== 1) return unavailable;
  try {
    const { metadata, error } = JSON.parse(output);
    const { totalDependencies, vulnerabilities } = metadata;
    if (error || !Number.isSafeInteger(totalDependencies) || totalDependencies < 1) return unavailable;
    const { info, low, moderate, high, critical } = vulnerabilities;
    if (![info, low, moderate, high, critical].every((n) => Number.isSafeInteger(n) && n >= 0))
      return unavailable;
    const total = info + low + moderate + high + critical;
    if (status !== 0 && total === 0) return unavailable;
    return {
      exit: high || critical ? 1 : 0,
      message: total
        ? `Dependency alerts · ${critical} critical, ${high} high, ${moderate} moderate, ${low} low, ${info} info. Review with pnpm audit.`
        : `Dependency check · No known advisories reported for ${totalDependencies} dependencies.`,
    };
  } catch {
    return unavailable;
  }
}

// Audit the full pnpm lockfile, including build tools. The checker runs away
// from the workspace and vault, without project scripts, user npm settings,
// private registry credentials or an inherited application environment.
export async function checkDependencies(signal, run = runFile) {
  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(), "fin-advisories-"));
    const file = await open(lockfile, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = await file.stat();
      if (!info.isFile() || !info.size || info.size > 16 * 1024 * 1024) return unavailable;
      await writeFile(join(dir, "pnpm-lock.yaml"), await file.readFile(), { mode: 0o600, flag: "wx" });
    } finally {
      await file.close();
    }
    await writeFile(join(dir, "package.json"), '{"name":"anonymous","private":true,"version":"1.0.0"}');
    const { stdout } = await run("pnpm", ["audit", "--json", "--registry=https://registry.npmjs.org"], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        TMPDIR: dir,
        CI: "true",
        NO_UPDATE_NOTIFIER: "1",
        CHECKPOINT_DISABLE: "1",
      },
      signal,
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return auditSummary(stdout, 0);
  } catch (error) {
    return auditSummary(error?.stdout, error?.code);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

// No background service. Stop checking when the private launcher closes.
export function monitorDependencies(initial, report, check = checkDependencies) {
  const controller = new AbortController();
  let timer;
  function schedule(result) {
    const hours = result.exit === 2 ? 1 : 24;
    timer = setTimeout(
      async () => {
        const next = await check(controller.signal).catch(() => unavailable);
        if (controller.signal.aborted) return;
        report(next);
        schedule(next);
      },
      hours * 60 * 60_000,
    ).unref();
  }
  schedule(initial);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkDependencies();
  console.log(result.message);
  process.exitCode = result.exit;
}
