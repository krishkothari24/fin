// Build the same transaction reader and device wire format for the Edge runtime.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const version = (name) =>
  JSON.parse(
    readFileSync("apps/api/node_modules/" + name + "/package.json", "utf8"),
  ).version;
for (const target of ["sandbox", "live", "spending"]) await build({
  entryPoints: [`apps/api/mobile/${target}.ts`],
  outfile: `supabase/functions/fin-${target}/bank.js`,
  bundle: true,
  platform: "node",
  target: "es2022",
  format: "esm",
  treeShaking: true,
  plugins: [
    {
      name: "edge-runtime",
      setup(build) {
        // Only the trial account classifier is needed. Avoid Node-only imports from the full CJS package.
        build.onResolve({filter: /^@fin\/shared$/}, () => ({path: resolve("packages/shared/src/trial.ts")}));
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
