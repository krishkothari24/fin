// This page is served from a separate, temporary loopback origin. It receives
// only a single Link token. The main Fin origin never loads Plaid JavaScript.
import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";

export function linkPage(res: ServerResponse, mode: "production" | "sandbox", trial = false, manage = false) {
  const nonce = randomBytes(24).toString("base64");
  const sdk = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'none'",
      "script-src 'nonce-" + nonce + "' " + sdk,
      "style-src 'nonce-" + nonce + "'",
      "style-src-attr 'unsafe-inline'",
      "frame-src https://cdn.plaid.com",
      "connect-src 'self' https://" + mode + ".plaid.com",
    ].join("; "),
  );
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Connect with Plaid · Fin</title>
    <style nonce="${nonce}">
    body {margin:0;background:#0d111a;color:#edf1ff;font:16px/1.6 system-ui; min-height:100vh;display:grid;place-items:center}
    main {max-width:24rem;padding:2rem} strong {color:#88f0cd} h1 {font-size:1.55rem;line-height:1.35}
    p {color:#afbdd2} button {font:inherit;padding:.55em 1.1em;border-radius:9px;color:#101927;background:#88f0cd;border:0;cursor:pointer}
    </style></head><body>
    <main><strong>Fin · ${mode === "sandbox" ? "Plaid Sandbox" : "Plaid Production"}</strong>
    <h1 id="title">Opening Plaid…</h1>
    <p id="detail" role="status">Keep the original Fin tab open while you connect.</p>
    <button type="button" hidden>Close tab</button></main>
    <script nonce="${nonce}">
    (async () => {
      const ticket = location.hash.slice(1);
      history.replaceState(null, "", "/");
      const title = document.getElementById("title");
      const detail = document.getElementById("detail");
      const close = document.querySelector("button");
      close.onclick = () => window.close();
      const fail = () => {
        title.textContent = "Connection interrupted";
        detail.textContent = "Return to Fin to check the connection. Close this tab before trying again.";
        close.hidden = false;
      };
      const post = async (path, data) => {
        const res = await fetch(path,{method:"POST",credentials:"omit",redirect:"error",
          headers:{"X-Fin-Ticket":ticket,"Content-Type":"application/json"},body:JSON.stringify(data)});
        if(!res.ok) throw new Error("Session unavailable");
        return res;
      };
      let completed = false;
      let pickerShown = false;
      async function finish(status, publicToken, selectedAccountIds, institutionId, labels) {
        if(completed) return;
        completed = true;
        try {
          await post("/result", {status, publicToken, selectedAccountIds, institutionId, pickerShown, labels});
          title.textContent = status === "success" ? "Return to Fin" : "Connection closed";
          detail.textContent = status === "success" ? "Check the original Fin tab to see whether the connection was verified. You can close this one." : "You can close this tab and return to Fin.";
          close.hidden = false;
          window.close();
        } catch {fail();}
      }
      try {
        const {linkToken} = await (await post("/session", {})).json();
        const script = document.createElement("script");
        script.nonce = "${nonce}";
        script.src = "${sdk}";
        await new Promise((ok, bad) => {script.onload = ok;script.onerror = bad;document.head.append(script);});
        Plaid.create({token:linkToken,
          onEvent: (event, metadata) => {
            if (event === "TRANSITION_VIEW" && metadata?.view_name === "SELECT_ACCOUNT") pickerShown = true;
          },
          onSuccess: (token, metadata) => {
            if (!${trial}) return finish("success", token);
            const accounts = metadata?.accounts ?? [];
            const labels = !pickerShown && Array.isArray(accounts) && (${manage} || accounts.length > 1)
              ? accounts.map(a => ({name:a?.name, subtype:a?.subtype, mask:a?.mask})) : undefined;
            finish("success", ${manage} ? undefined : token, Array.isArray(accounts) ? accounts.map(a => a?.id) : undefined,
              metadata?.institution?.institution_id, labels);
          },
          onExit: err => finish(err ? "error" : "canceled")}).open();
      } catch {await finish("error");fail();}
    })();
    </script></body></html>`);
}
