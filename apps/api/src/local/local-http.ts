import express, { Request, Response, NextFunction } from "express";
import { resolve } from "node:path";
import { NestExpressApplication } from "@nestjs/platform-express";
import { ConfigService } from "@nestjs/config";

export function applyLocalRoutes(app: NestExpressApplication, port: number, root: string) {
  const host = "127.0.0.1:" + port;
  const origin = "http://" + host;
  const trial = !!app.get(ConfigService).get("FIN_LOCAL_TRIAL");
  const reader = "/statement-pdf.worker.mjs";
  app.use((req: Request, res: Response, next: NextFunction) => {
    // The PDF worker reads transferred bytes only. Give its response a
    // separate policy without network access or additional scripts.
    const pdfWorker = req.path === reader;
    // Keep scripts and network connections on the app origin. Only the
    // single-use, separate Link tab can load the Plaid SDK.
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'none'",
        "base-uri 'none'",
        trial ? "form-action 'none'" : "form-action 'self'",
        "frame-ancestors 'none'",
        "frame-src 'none'",
        !pdfWorker ? "worker-src " + origin + reader : "worker-src 'none'",
        "object-src 'none'",
        pdfWorker ? "connect-src 'none'" : "connect-src 'self'",
        pdfWorker ? "script-src 'none'" : "script-src 'self'",
        "script-src-attr 'none'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
      ].join("; "),
    );
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=(), clipboard-read=()",
    );
    res.vary("Origin");
    res.vary("Sec-Fetch-Site");
    const path = req.path.toLowerCase();
    const write = !["GET", "HEAD"].includes(req.method);
    const site = req.get("sec-fetch-site");
    const phoneRelay = req.method === "POST" && !req.headers.origin && !site &&
      /^\/api\/local\/iphone-sync\/(redeem|accounts|changes|investments)$/.test(path);
    if (
      req.headers.host !== host ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (path.startsWith("/api/") && site && site !== "same-origin" && site !== "none") ||
      (trial && write && !phoneRelay && (req.headers.origin !== origin || (site && site !== "same-origin")))
    ) {
      res.sendStatus(403);
      return;
    }
    if (
      path.startsWith("/api/plaid/") ||
      (trial && /^\/api\/(?:local\/(?:ai|backup|password)|advisor\/routing)(?:\/|$)/.test(path)) ||
      /^\/api\/items\/[^/]+\/reauth-(?:token|complete)\/?$/i.test(req.path)
    ) {
      res.sendStatus(404);
      return;
    }
    next();
  });
  if (trial) {
    const small = express.json({ limit: "4kb", inflate: false });
    const normal = express.json({ limit: "3mb", inflate: false });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (["GET", "HEAD"].includes(req.method)) return next();
      const hasBody = !!req.headers["transfer-encoding"] || Number(req.headers["content-length"]) > 0;
      if (
        hasBody &&
        (!req.is("application/json") ||
          (req.headers["content-encoding"] && req.headers["content-encoding"] !== "identity"))
      ) {
        res.sendStatus(415);
        return;
      }
      const parse = /^\/api\/(local|items)(\/|$)/i.test(req.path) ? small : normal;
      parse(req, res, (error) => {
        if (error) {
          // Parser errors may reference the supplied data. Never forward
          // those error objects to logs, traces or the JSON response.
          res.sendStatus(error.status === 413 ? 413 : 400);
          return;
        }
        next();
      });
    });
  }
  app.use(express.static(root));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === "GET" && !req.path.startsWith("/api/") && req.accepts("html"))
      res.sendFile(resolve(root, "index.html"));
    else next();
  });
}
