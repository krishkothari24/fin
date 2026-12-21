// Loaded only in the ephemeral test process. Never forward provider calls.
const assert = require("node:assert/strict");
assert.equal(process.env.NODE_ENV, "test");
const original = global.fetch;
global.fetch = async (url, options) => {
  if (new URL(url).hostname !== "api.openai.com") return original(url, options);
  assert.equal(options.redirect, "error");
  assert.match(options.headers.Authorization, /^Bearer sk-test-/);
  if (url.endsWith("/models")) return Response.json({ data: [{ id: "gpt-6-luna" }] });
  assert.equal(url, "https://api.openai.com/v1/responses");
  const b = JSON.parse(options.body);
  assert.equal(b.store, false);
  assert.equal(b.text.format.strict, true);
  assert.doesNotMatch(options.body, /sk-test-|Teahouse|Hosted checking|access_token/);
  const plan = {
    tool: "worth",
    also: [],
    parts: [],
    merchant: "",
    ticker: "",
    account: "",
    start: "",
    end: "",
  };
  return Response.json({
    model: b.model,
    status: "completed",
    usage: { input_tokens: 1200, output_tokens: 100 },
    output: [
      { type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(plan) }] },
    ],
  });
};
