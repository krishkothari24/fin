import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { deploymentIssues } from "../src/config/hosted-settings";
import { validateEnv } from "../src/config/env.validation";

function read(path: string) {
  return existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
}
try {
  const server = { ...read(resolve(__dirname, "../.env")), ...process.env };
  const web = { ...read(resolve(__dirname, "../../web/.env")), ...process.env };
  const issues = deploymentIssues(server, web);
  if (!issues.length) {
    try {
      validateEnv(server);
    } catch {
      issues.push("Check the remaining API settings against apps/api/.env.example.");
    }
  }
  if (issues.length) {
    console.error("Hosted configuration is incomplete. Local mode remains available.");
    for (const issue of issues) console.error("- " + issue);
    console.error("See docs/CREDENTIALS.md for provider links and destinations.");
    process.exitCode = 1;
  } else {
    console.log("Hosted settings passed offline format checks. Values are hidden.");
    console.log(
      "Verify provider access, TLS certificates, database permissions, callback URLs and web CSP on staging.",
    );
  }
} catch {
  console.error("Could not read configuration. Check the two environment files and permissions.");
  process.exitCode = 1;
}
