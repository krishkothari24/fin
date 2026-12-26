// Build the same transaction reader and device wire format for the Edge runtime.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const version = (name) =>
  JSON.parse(
    readFileSync("apps/api/node_modules/" + name + "/package.json", "utf8"),
  ).version;
await build({
  entryPoints: ["apps/api/mobile/sandbox.ts"],
  outfile: "supabase/functions/fin-sandbox/bank.js",
  bundle: true,
  platform: "node",
  target: "es2022",
  format: "esm",
  treeShaking: true,
  plugins: [
    {
      name: "edge-runtime",
      setup(build) {
        build.onResolve({ filter: /^(postgres|zod)$/ }, ({ path }) => ({
          path: "npm:" + path + "@" + version(path),
          external: true,
        }));
        // The shared readers only need throwable errors, not the Nest HTTP runtime.
        build.onResolve({ filter: /^@nestjs\/common$/ }, () => ({
          path: "exceptions",
          namespace: "edge",
        }));
        build.onLoad({ filter: /.*/, namespace: "edge" }, () => ({
          contents:
            "export class ConflictException extends Error {} export class BadRequestException extends Error {} export class ServiceUnavailableException extends Error {}",
        }));
      },
    },
  ],
});
