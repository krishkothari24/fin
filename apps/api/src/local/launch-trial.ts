// The launcher supplies credentials through a private pipe after all builds
// and migrations. Neither argv nor the process's launch environment contains
// Plaid secrets. Never include stdin or an exception in startup diagnostics.
import { prepareTrialConfiguration } from "../config/trial-configuration";

async function startTrial() {
  if (!process.connected || process.env.FIN_LOCAL_TRIAL !== "guided") throw Error();
  // Cover startup before main has registered its graceful disconnect hook.
  const abort = () => process.exit(1);
  process.once("disconnect", abort);
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const part of process.stdin) {
    raw += part;
    if (raw.length > 8192) throw Error();
  }
  prepareTrialConfiguration(JSON.parse(raw));
  raw = "";
  await import("../main");
  process.off("disconnect", abort);
}
void startTrial().catch(() => process.exit(1));
