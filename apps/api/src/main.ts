import { applyLocalRoutes } from "./local/local-http";
import { LocalSessions } from "./local/local-session";
import { TrialHistoryService } from "./sync/trial-history.service";
import { resolve } from "node:path";
import { NestExpressApplication } from "@nestjs/platform-express";
import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { applyHardening } from "./bootstrap";
import { logLine } from "./observability/structured-logger";

let modelStopped = false;
let localConfig: ConfigService | undefined;
if (process.env.FIN_LOCAL_DIR && process.connected) {
  // Stop handing questions to the model port if the managed runtime exits,
  // even while the API itself is still starting.
  process.on("message", (message) => {
    if (message === "disable-local-model") {
      modelStopped = true;
      localConfig?.set("OLLAMA_MODEL", "");
    }
  });
  process.on("disconnect", () => process.kill(process.pid, "SIGTERM"));
}

async function bootstrap() {
  if (process.env.FIN_PROCESS_ROLE === "worker") {
    const worker = await NestFactory.createApplicationContext(AppModule);
    worker.enableShutdownHooks();
    return;
  }
  // rawBody: true keeps the unparsed body available (req.rawBody) so we can
  // verify Plaid's webhook signature over the exact bytes Plaid hashed.
  // The trial has no webhook. Check its origin and payload type before
  // parsing any data and avoid an additional raw copy of the sign-in body.
  const trial = !!process.env.FIN_LOCAL_TRIAL;
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: !trial,
    bodyParser: !trial,
  });
  if (!trial) app.useBodyParser("json", { limit: "3mb" });
  applyHardening(app);

  const config = app.get(ConfigService);
  const nodeEnv = config.get<string>("NODE_ENV", "development");
  const port = config.get<number>("PORT") ?? 3000;
  if (config.get("FIN_LOCAL_DIR")) {
    localConfig = config;
    if (config.get("FIN_LOCAL_TRIAL") && process.connected) {
      const sessions = app.get(LocalSessions);
      const history = app.get(TrialHistoryService);
      let job: { id: string; cancelled: boolean } | undefined;
      process.on("message", (message) => {
        if (
          message &&
          typeof message === "object" &&
          "history" in message &&
          typeof message.history === "string" &&
          /^[a-f0-9]{32}$/.test(message.history) &&
          "action" in message
        ) {
          const id = message.history;
          if (message.action === "cancel") {
            if (job?.id === id) job.cancelled = true;
          } else if (message.action === "preview" || message.action === "apply") {
            const reply = (report: unknown) => {
              if (process.connected) process.send?.({ history: id, report }, () => {});
            };
            if (job) return reply({ state: "busy" });
            const current = { id, cancelled: false };
            job = current;
            void history
              .run(message.action === "apply", () => current.cancelled || !process.connected)
              .then(reply, () => reply({ state: "interrupted" }))
              .finally(() => {
                job = undefined;
              });
          }
          return;
        }
        if (
          typeof message !== "object" ||
          !message ||
          !("trialCode" in message) ||
          typeof message.trialCode !== "string" ||
          !/^[a-f0-9]{64}$/.test(message.trialCode)
        )
          return;
        sessions.replaceTrialCode(message.trialCode);
        process.send?.("fin-trial-code-ready", () => {});
      });
    }
    if (modelStopped) config.set("OLLAMA_MODEL", "");
    const root =
      config.get("FIN_LOCAL_TRIAL") || (nodeEnv === "test" && process.env.FIN_LOCAL_TEST_BUILD === "true")
        ? resolve(config.getOrThrow<string>("FIN_LOCAL_DIR"), "dist-local")
        : resolve(__dirname, "../../web/dist-local");
    applyLocalRoutes(app, port, root);
    await app.listen(port, "127.0.0.1");
    if (process.connected) process.send?.("fin-local-listening");
  } else await app.listen(port);
  logLine("info", "fin-api listening", {
    port,
    env: nodeEnv,
    url: `http://localhost:${port}/api/health`,
  });
}

void bootstrap();
