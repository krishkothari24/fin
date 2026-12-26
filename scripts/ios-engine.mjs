// Generate a browser-compatible Prisma client and the matching in-memory schema.
// No connection, credentials, migrations or data from the developer's database.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("../apps/api", import.meta.url)));
const dir = "src/generated";
mkdirSync(dir, { recursive: true });
const schema = readFileSync("prisma/schema.prisma", "utf8")
  .replace('provider = "prisma-client-js"', '$&\n  engineType = "client"\n  output = "./phone"')
  .replace(/url\s+= env\("DATABASE_URL"\)/, 'url = "postgresql://localhost/fin"')
  .replace(/directUrl\s+= env\("DIRECT_URL"\)/, "");
writeFileSync(dir + "/phone.prisma", schema);
const prisma = (...args) => execFileSync("node_modules/.bin/prisma", args, {encoding:"utf8"});
prisma("generate", "--schema", dir + "/phone.prisma");
writeFileSync(dir + "/phone.sql", prisma("migrate", "diff", "--from-empty", "--to-schema-datamodel", dir + "/phone.prisma", "--script"));
const path = dir + "/phone/wasm.js";
const client = readFileSync(path, "utf8");
const loader = /const loader = .*#wasm-compiler-loader.*\s+const compiler = .*\s+return compiler/;
if (!loader.test(client)) throw Error("Review Prisma WASM loader after upgrade.");
writeFileSync(path, client.replace(loader, `const url = (await import('./query_compiler_bg.wasm?url')).default
    const response = await fetch(url)
    return WebAssembly.compile(await response.arrayBuffer())`));
// Prisma 6's edge runtime substitutes decimal.js-light (missing min, max,
// floor and several rounding modes), and tests SharedArrayBuffer even in
// non-isolated WebViews. Keep full Decimal semantics for both input and output.
const runtimePath = dir + "/phone/runtime/wasm-compiler-edge.js";
const runtime = readFileSync(runtimePath, "utf8");
const decimal = /\w+=class extends (\w+)\{static isDecimal\(t\)\{return t instanceof \1\}static random\(t=20\).*?\}\}\},(\w+)=(\w+)\}\);/;
if (!decimal.test(runtime) || !runtime.includes("e instanceof SharedArrayBuffer")) throw Error("Review Prisma edge compatibility after upgrade.");
writeFileSync(runtimePath, runtime
  .replace(decimal, '$3=require("decimal.js"),$2=$3});')
  .replace("e instanceof SharedArrayBuffer", '(typeof SharedArrayBuffer!=="undefined"&&e instanceof SharedArrayBuffer)'));
