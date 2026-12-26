import ts from "typescript";
import path from "node:path";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

let publicConfig: Record<string, string>;
export default defineConfig(({ mode }) => ({
  // The private launcher supplies the full public configuration itself.
  envDir: mode === "ios" || process.env.VITE_FIN_LOCAL === "true" ? false : undefined,
  define: mode === "ios" ? { "import.meta.env.VITE_FIN_LOCAL": '"true"' } : undefined,
  build: mode === "ios" ? { outDir: "dist-ios", target: "safari17" } : undefined,
  plugins: [
    {
      name: "device-finance-services",
      enforce: "pre",
      transform(code, id) {
        if (mode !== "ios" || !id.includes("/apps/api/") || !id.endsWith(".ts")) return;
        // Server dependency injection relies on emitted type metadata. On the
        // phone dependencies are explicit, so type-only imports must disappear.
        return ts.transpileModule(code, { compilerOptions: {
          experimentalDecorators: true, emitDecoratorMetadata: false,
          module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022
        }}).outputText;
      }
    },
    react(),
    tailwindcss(),
    {
      name: "fin-ios-entry",
      apply: "build",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          if (mode !== "ios") return html;
          return html
            .replace("/src/main.tsx", "/src/ios/main.tsx")
            .replace("initial-scale=1.0", "initial-scale=1.0, viewport-fit=cover")
            .replace("<head>", `<head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'" />`);
        },
      },
    },
    {
      name: "local-statement-reader",
      apply: "build",
      generateBundle() {
        if (mode !== "ios" && publicConfig.VITE_FIN_LOCAL !== "true") return;
        // A fixed path lets the trial allow only this worker in the CSP.
        this.emitFile({
          type: "asset",
          fileName: "statement-pdf.worker.mjs",
          source: readFileSync(new URL(import.meta.resolve("pdfjs-dist/build/pdf.worker.min.mjs"))),
        });
      },
    },
    {
      name: "protect-public-settings",
      transformIndexHtml(html, ctx) {
        if (mode === "ios" || ctx.server) return html;
        const env = publicConfig;
        if (!env || env.VITE_FIN_LOCAL === "true" || !env.VITE_SUPABASE_URL) return html;
        const origins = [env.VITE_SUPABASE_URL, env.VITE_API_BASE_URL]
          .filter((v) => v && v !== "/api")
          .map((v) => {
            const url = new URL(v);
            if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
              throw Error("Expected HTTPS in hosted browser settings");
            return url.origin;
          });
        const bank = env.VITE_BANK_SYNC !== "off";
        const csp = [
          "default-src 'self'",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'self'",
          "script-src 'self'" + (bank ? " https://cdn.plaid.com/link/v2/stable/link-initialize.js" : ""),
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self'",
          "frame-src " + (bank ? "https://cdn.plaid.com" : "'none'"),
          "connect-src 'self' " +
            origins.join(" ") +
            (bank ? " https://production.plaid.com https://sandbox.plaid.com" : ""),
        ].join("; ");
        return [
          {
            tag: "meta",
            attrs: { "http-equiv": "Content-Security-Policy", content: csp },
            injectTo: "head-prepend",
          },
        ];
      },
      configResolved(config) {
        publicConfig = config.env;
        for (const [name, value] of Object.entries(config.env)) {
          if (!name.startsWith("VITE_") || !value) continue;
          if (
            /(SECRET|PASSWORD|DATABASE_URL|DIRECT_URL|ENCRYPTION_KEY|PRIVATE_KEY|SERVICE_ROLE|PLAID_CLIENT_ID)/.test(
              name,
            ) ||
            /^(sb_secret_|sk-|postgres(?:ql)?:)/.test(String(value)) ||
            /OPENAI|QUEUE_DATABASE/.test(name) ||
            (name === "VITE_SUPABASE_PUBLISHABLE_KEY" &&
              !/^sb_publishable_[A-Za-z0-9_-]+$/.test(String(value)))
          ) {
            throw new Error(
              "Remove private settings from the web build. Use the Supabase publishable key only.",
            );
          }
        }
      },
    },
  ],
  resolve: {
    alias: {
      ...(mode === "ios" ? {
        "fin-device": path.resolve(import.meta.dirname, "./engine/index.ts"),
        "@prisma/client": path.resolve(import.meta.dirname, "../api/src/generated/phone/wasm.js"),
        "node:crypto": path.resolve(import.meta.dirname, "./src/ios/crypto.ts"),
        "@nestjs/common": path.resolve(import.meta.dirname, "./src/ios/service-runtime.ts"),
        "csv-parse/sync": "csv-parse/browser/esm/sync",
      } : {}),
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  // @fin/shared is a workspace-linked CJS build (tsc, not bundled). Vite serves
  // linked packages' source as-is over /@fs/ by default, skipping the CJS->ESM
  // interop it normally does via esbuild's dependency pre-bundler — so named
  // *value* imports (not just types) silently fail to resolve. Forcing it through
  // optimizeDeps fixes that.
  optimizeDeps: {
    include: ["@fin/shared"],
  },
  server: {
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/.fin-local/**",
        "**/.fin-tools/**",
        "**/plaid.env",
        "**/.fin-recovery-*/**",
        "**/*.finbackup",
        "**/test-results/**",
      ],
    },
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
}));
