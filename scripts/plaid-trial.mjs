// macOS-only, foreground trial. Keep the encrypted volume separate from the
// checkout, Sandbox, personal imports, and the ordinary backup/restore paths.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  privatePrompts,
  privateTerminal,
  validatePlaid,
  readLocalPlaid,
  saveLocalPlaid,
} from "./local-plaid.mjs";

const diskutil = "/usr/sbin/diskutil";
export const trialRoot = resolve(homedir(), "Library/Application Support/Fin Plaid Trial");
export const trialMount = resolve(trialRoot, "vault");
export const trialSocket = resolve(trialRoot, "launcher.sock");
export const trialEnv = () => ({
  PATH: process.env.PATH,
  HOME: homedir(),
  TMPDIR: tmpdir(),
  LANG: "en_US.UTF-8",
  CHECKPOINT_DISABLE: "1",
  PRISMA_HIDE_UPDATE_MESSAGE: "1",
});

export function requirePrivate(path, directory = false) {
  const info = lstatSync(path);
  if (
    info.uid !== process.getuid() ||
    info.mode & 0o077 ||
    (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
  )
    throw Error("The trial requires owner-only files and directories without links.");
  return info;
}

function run(bin, args, input) {
  const result = spawnSync(bin, args, {
    env: trialEnv(),
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.status !== 0) throw Error("Could not complete the private volume operation.");
  return result.stdout;
}

// An encrypted image can still be attached after its mount point disappears.
// Never force it off a device, pass a secret to this probe or print disk metadata.
async function verifyTrialImage(image) {
  for (let attempt = 0; ; attempt++) {
    requirePrivate(image);
    const probe = spawnSync("/usr/bin/hdiutil", ["isencrypted", image], {
      env: trialEnv(),
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (probe.status === 0 && /^encrypted: YES$/m.test(probe.stdout)) return;
    if (probe.status !== 0 && /resource (temporarily unavailable|busy)/i.test(probe.stderr ?? "")) {
      if (attempt < 3) {
        await delay(700);
        continue;
      }
      throw Error(
        "The Fin vault is still in use. Wait for the other trial to eject it, then reopen Fin. " +
          "If it stays busy, see docs/PLAID-TRIAL.md. No passphrase was tested.",
      );
    }
    throw Error("Could not verify encryption. Refusing to mount the trial volume.");
  }
}

export async function mountTrial(check) {
  if (process.platform !== "darwin" || run("/usr/bin/fdesetup", ["isactive"]).trim() !== "true")
    throw Error("This Mac trial requires FileVault. No Plaid credentials were requested.");
  const root = check ? mkdtempSync(resolve(tmpdir(), "fin-trial-")) : trialRoot;
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const parent = requirePrivate(root, true);
  const image = resolve(root, "Fin.asif");
  const mount = resolve(root, "vault");
  const home = resolve(mount, "workspace");
  if (lstatSync(mount, { throwIfNoEntry: false }))
    throw Error("The trial volume is already mounted or its path is occupied. See docs/PLAID-TRIAL.md.");
  const fresh = !lstatSync(image, { throwIfNoEntry: false });
  if (!fresh) await verifyTrialImage(image);
  let pass = check
    ? randomBytes(32).toString("hex")
    : await privatePrompts(async (ask) => {
        console.log("\nFin · Plaid Production · private US account trial");
        console.log("Use a private Terminal. Input is hidden. No bank sign-in details belong here.");
        console.log(
          "The vault is separate from your other Fin data. Save its passphrase in a password manager.",
        );
        const value = await ask(
          fresh ? "Create a unique vault passphrase (16+ characters)" : "Vault passphrase",
        );
        if (value.length < 16 || value.length > 256 || /[\0\r\n]/.test(value))
          throw Error("Use a passphrase of 16–256 characters.");
        if (fresh && value !== (await ask("Confirm vault passphrase")))
          throw Error("Passphrases did not match.");
        return value;
      });
  if (fresh)
    run(
      diskutil,
      [
        "image",
        "create",
        "blank",
        "--encrypt",
        "--stdinpassphrase",
        "--format",
        "ASIF",
        "--size",
        "2G",
        "--volumeName",
        "Fin Trial",
        image,
      ],
      pass + "\n",
    );
  // Recheck after the interactive prompt in case the file changed while waiting.
  await verifyTrialImage(image);
  try {
    run(
      diskutil,
      [
        "image",
        "attach",
        "--stdinpassphrase",
        "--nobrowse",
        "--mountPoint",
        mount,
        "--mountOptions",
        "nobrowse,nosuid,nodev,noexec,noowners",
        image,
      ],
      pass + "\n",
    );
  } catch {
    throw Error("Could not unlock the trial volume. Check the vault passphrase and try again.");
  } finally {
    pass = undefined;
  }
  const volume = lstatSync(mount);
  if (!volume.isDirectory() || volume.dev === parent.dev)
    throw Error("The trial requires a separate encrypted volume.");
  let attached = true;
  const close = () => {
    if (!attached) return true;
    try {
      // Never eject another volume placed at the same path, or force an
      // unmount when another program still has a file open.
      const current = lstatSync(mount);
      if (!current.isDirectory() || current.dev !== volume.dev || current.ino !== volume.ino)
        throw Error("The trial mount changed.");
      run(diskutil, ["eject", mount]);
      if (lstatSync(mount, { throwIfNoEntry: false })?.dev === volume.dev)
        throw Error("The trial volume did not detach.");
      attached = false;
      if (check) rmSync(root, { recursive: true, force: true });
      console.log("Trial volume ejected.");
      return true;
    } catch {
      console.error("Couldn’t verify trial ejection. Check Disk Utility and see docs/PLAID-TRIAL.md.");
      process.exitCode = 1;
      return false;
    }
  };
  process.on("exit", close);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  requirePrivate(home, true);
  const idFile = resolve(home, "link-user");
  if (!existsSync(idFile)) writeFileSync(idFile, randomUUID(), { flag: "wx", mode: 0o600, flush: true });
  requirePrivate(idFile);
  return { home, root, userId: readFileSync(idFile, "utf8"), close };
}

// This .env.local lives in the mounted workspace, outside the checkout and
// static web root. Never source it or copy the values into process.env.
export async function chooseTrialKeys(home, ask) {
  requirePrivate(home, true);
  const file = resolve(home, ".env.local");
  const saved = !!lstatSync(file, { throwIfNoEntry: false });
  if (saved) requirePrivate(file);
  console.log("Plaid Production · Real connections may incur fees or use a Trial slot. Ctrl+C cancels.");
  const prompt = saved
    ? "Press Return to use saved keys, or type replace, once or forget"
    : "Type save and press Return to store keys in this vault, or type once for this run only";
  const options = saved ? ["", "replace", "once", "forget", "production"] : ["save", "once", "production"];
  console.log("Input is hidden. Choose an option first. Enter each key only when asked.");
  let option;
  for (;;) {
    option = (await ask(prompt)).trim().toLowerCase();
    if (option === "cancel") return;
    if (options.includes(option)) break;
    console.log("Unrecognized choice. No keys were saved. Try again or press Ctrl+C to cancel.");
  }
  if (saved && (option === "" || option === "production")) {
    try {
      return readLocalPlaid(home, true);
    } catch {
      throw Error("Couldn’t read saved Production keys. Restart and choose replace.");
    }
  }
  if (saved && option === "forget") {
    requirePrivate(file);
    rmSync(file);
    console.log("Saved keys removed. Bank authorizations remain active. Relaunch to enter keys.");
    return;
  }
  const remember = saved ? option === "replace" : option === "save";
  console.log(remember ? "Keys will be saved in the encrypted vault." : "Using keys for this run only.");
  let keys;
  while (!keys) {
    const id = await ask("Plaid client ID");
    const secret = await ask("Plaid Production secret");
    try {
      keys = validatePlaid({ PLAID_ENV: "production", PLAID_CLIENT_ID: id, PLAID_SECRET: secret });
    } catch {
      console.log("Check the client ID and Production secret. Enter both again or press Ctrl+C to cancel.");
    }
  }
  if (remember) {
    saveLocalPlaid(home, keys, true);
    requirePrivate(file);
    console.log("Production keys saved in the encrypted vault.");
  }
  return keys;
}

export async function trialCredentials(check, home) {
  const keys = check
    ? { PLAID_CLIENT_ID: randomUUID(), PLAID_SECRET: randomUUID() }
    : await privatePrompts((ask) => chooseTrialKeys(home, ask));
  if (!keys) return;
  const { code, hash } = issueCode();
  return {
    code,
    credentials: {
      ...validatePlaid({ ...keys, PLAID_ENV: "production" }),
      FIN_TRIAL_CODE_HASH: hash,
    },
  };
}

function issueCode() {
  const code = randomBytes(12).toString("base64url");
  return { code, hash: createHash("sha256").update(code).digest("hex") };
}

// The same private IPC channel used by the launcher can replace a code.
// No code is sent over the status socket or returned by an HTTP endpoint.
export function replaceCode(api) {
  return new Promise((resolve, reject) => {
    const { code, hash } = issueCode();
    const cleanup = () => {
      clearTimeout(timer);
      api.off("message", ready);
      api.off("exit", fail);
    };
    const ready = (msg) => {
      if (msg !== "fin-trial-code-ready") return;
      cleanup();
      resolve(code);
    };
    const fail = () => {
      cleanup();
      reject(Error("Could not issue a fresh code."));
    };
    const timer = setTimeout(fail, 5000).unref();
    api.on("message", ready);
    api.once("exit", fail);
    api.send({ trialCode: hash }, (err) => {
      if (err) fail();
    });
  });
}

export function watchTrialCodes(api, initial) {
  const terminal = privateTerminal();
  let timer,
    busy = false,
    closed = false;
  function clear() {
    if (!timer) return;
    clearTimeout(timer);
    timer = undefined;
    process.stdout.write("\r\x1b[2K");
  }
  function show(code) {
    clear();
    timer = setTimeout(clear, 5 * 60_000).unref();
    process.stdout.write("Temporary Fin code   " + code);
  }
  function stop() {
    if (closed) return;
    closed = true;
    clear();
    if (api.connected) api.kill();
  }
  // If the private terminal disappears or receives EOF, do not leave a
  // live trial running without its only way to issue a fresh code.
  terminal.once("close", stop);
  terminal.once("SIGINT", stop);
  terminal.on("line", async (line) => {
    if (closed || line || busy || !api.connected) return;
    busy = true;
    clear();
    try {
      const next = await replaceCode(api);
      if (!closed && api.connected) show(next);
    } catch {
      if (!closed && api.connected) console.log("Couldn’t get a fresh code. Press Return to retry.");
    } finally {
      busy = false;
    }
  });
  const unlocked = (msg) => {
    if (msg === "fin-trial-unlocked") clear();
  };
  api.on("message", unlocked);
  console.log("Each code works once for up to 5 minutes. Press Return here for a fresh code.");
  show(initial);
  return {
    clear,
    close() {
      closed = true;
      api.off("message", unlocked);
      clear();
      terminal.close();
    },
  };
}
