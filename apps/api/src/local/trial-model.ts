import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, lstat } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { ModelOptions } from "../advisor/protocol";
import { LocalSessions } from "./local-session";

const runFile = promisify(execFile);
const host = "127.0.0.1";
const name = "qwen3.5:9b";
const binary = resolve(".fin-local/ollama/ollama");
const models = resolve(".fin-local/ollama/models");
const manifest = resolve(models, "manifests/registry.ollama.ai/library/qwen3.5/9b");
const system = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8" };
type Runner = { child: ChildProcess; port: number };
const closed = () => new Error("Private model unavailable.");

async function choosePort() {
  const server = createServer();
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, host, ok);
  });
  const address = server.address();
  await new Promise<void>((ok) => server.close(() => ok()));
  if (!address || typeof address === "string") throw closed();
  return address.port;
}

// Do not hand a question to a previously running Ollama instance, a proxy,
// or another process that took the port after a crash.
async function ownsListener({ child, port }: Runner) {
  if (!child.pid || child.killed || child.exitCode !== null || child.signalCode !== null) return false;
  const { stdout } = await runFile(
    "/usr/sbin/lsof",
    ["-a", "-nP", "-p", String(child.pid), "-iTCP:" + port, "-sTCP:LISTEN", "-Fn"],
    { env: system, timeout: 2000 },
  );
  return stdout.split("\n").includes("n" + host + ":" + port);
}

@Injectable()
export class TrialModel implements OnModuleDestroy {
  readonly enabled: boolean;
  private runner?: Runner;
  private launching?: Promise<Runner>;
  private life = new AbortController();
  private readonly unsubscribe: () => void;
  private readonly home: string;
  constructor(config: ConfigService, sessions: LocalSessions) {
    this.home = resolve(config.get<string>("FIN_LOCAL_DIR") ?? ".", "private-model");
    this.enabled =
      config.get("FIN_LOCAL_TRIAL") === "guided" &&
      !!config.get("FIN_LOCAL_DIR") &&
      config.get("FIN_AI") === "off" &&
      process.platform === "darwin" &&
      process.arch === "arm64" &&
      existsSync(binary) &&
      existsSync(manifest);
    this.unsubscribe = sessions.onRevoke(() => this.stop());
    if (this.enabled && process.connected) process.send?.("fin-trial-model-available", () => {});
  }

  // Capture the current lifetime before dispatch. Locking the workspace
  // cancels in-flight requests, including the gap between model calls.
  get options(): ModelOptions | undefined {
    if (!this.enabled) return;
    const life = this.life.signal;
    return { name, request: (body, signal) => this.request(body, AbortSignal.any([life, signal]), life) };
  }

  private async start(life: AbortSignal) {
    await runFile(
      "/usr/bin/codesign",
      [
        "--verify",
        "--strict",
        '-R=anchor apple generic and identifier "ai.ollama.ollama" and certificate leaf[subject.OU] = "3MU9H2V9Y9"',
        binary,
      ],
      { env: system, timeout: 6000 },
    );
    await mkdir(this.home, { mode: 0o700, recursive: true });
    const home = await lstat(this.home);
    if (!home.isDirectory() || home.uid !== process.getuid?.() || home.mode & 0o077) throw closed();
    const port = await choosePort();
    life.throwIfAborted();
    // Only model weights are shared with the ordinary local app. No database
    // URL, vault key, API key, inherited proxy, request log or cloud fallback.
    const child = spawn(binary, ["serve"], {
      cwd: this.home,
      stdio: "ignore",
      env: {
        ...system,
        HOME: this.home,
        TMPDIR: this.home,
        OLLAMA_HOST: host + ":" + port,
        OLLAMA_MODELS: models,
        OLLAMA_NO_CLOUD: "1",
        OLLAMA_NOPRUNE: "1",
        OLLAMA_KV_CACHE_DIR: this.home,
        OLLAMA_KV_CACHE_DISK_SIZE: "0",
        OLLAMA_KV_CACHE_POLICY: "lean",
        OLLAMA_CONTEXT_LENGTH: "8192",
        OLLAMA_MAX_LOADED_MODELS: "1",
        OLLAMA_NUM_PARALLEL: "1",
      },
    });
    const runner = { child, port };
    this.runner = runner;
    const ended = () => {
      if (this.runner === runner) this.runner = undefined;
    };
    child.once("error", ended);
    child.once("exit", ended);
    try {
      for (let i = 0; i < 60; i++) {
        if (this.runner !== runner || life.aborted) throw closed();
        if (await ownsListener(runner).catch(() => false)) return runner;
        await delay(100, undefined, { signal: life });
      }
      throw closed();
    } catch (e) {
      if (this.runner === runner) {
        this.runner = undefined;
        child.kill();
      }
      throw e;
    }
  }

  private async request(body: string, signal: AbortSignal, life: AbortSignal) {
    signal.throwIfAborted();
    if (!this.runner && !this.launching) {
      const promise = this.start(life);
      this.launching = promise;
      const done = () => {
        if (this.launching === promise) this.launching = undefined;
      };
      void promise.then(done, done);
    }
    const runner = this.launching ? await this.launching : this.runner;
    if (!runner || !(await ownsListener(runner)) || this.runner !== runner) throw closed();
    signal.throwIfAborted();
    const response = await fetch("http://" + host + ":" + runner.port + "/api/chat", {
      method: "POST",
      redirect: "error",
      signal,
      body,
      headers: { "Content-Type": "application/json" },
    });
    if (!response.ok || this.runner !== runner) throw closed();
    return response.json();
  }

  private stop() {
    this.life.abort();
    this.life = new AbortController();
    this.launching = undefined;
    const runner = this.runner;
    this.runner = undefined;
    if (runner) runner.child.kill();
    return runner?.child;
  }

  async onModuleDestroy() {
    this.unsubscribe();
    const child = this.stop();
    if (child && child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((ok) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          ok();
        }, 3000);
        child.once("exit", () => {
          clearTimeout(timer);
          ok();
        });
      });
    }
  }
}
