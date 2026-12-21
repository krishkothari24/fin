import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { AiDevice } from "../local/ai-device";
import { PERSONAL_ID } from "../local/identity";
import { choose, FrontierTurn, price, sensitive } from "./frontier";
import { D } from "./calculations";
import { payoff } from "./payoff";
import { catalog } from "./skills";
import { z } from "zod";

const original = global.fetch;
const apiKey = "sk-test-" + "a".repeat(40);
const salt = "1".repeat(32);
const user = { id: PERSONAL_ID };
const patch = {
  apiKey,
  mode: "auto",
  version: "",
  remember: false,
  shareMetrics: false,
  monthlyBudgetCents: 10,
};
let home: string, device: AiDevice;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "fin-ai-"));
  device = new AiDevice(home);
  device.attach(user, Buffer.alloc(32, 3), salt, Date.now() + 60000);
  global.fetch = jest.fn();
});
afterEach(() => {
  global.fetch = original;
  device.detach(user);
  rmSync(home, { force: true, recursive: true });
});
it("keeps a transient key confined to the actual authenticated session", () => {
  const status = device.save(user, patch);
  expect(JSON.stringify(status)).not.toContain(apiKey);
  expect(() => device.status({ ...user })).toThrow();
  expect(() => device.save(user, patch)).toThrow();
  device.detach(user);
  expect(() => device.checkKey(user)).toThrow();
  device.attach(user, randomBytes(32), salt, Date.now() + 60000);
  expect(device.status(user).credential).toBe("none");
});
it("rewraps encrypted storage, detects corruption and never silently replaces an unreadable key", () => {
  device.save(user, { ...patch, remember: true });
  const file = join(home, "ai-" + salt + ".enc");
  expect(statSync(file).mode & 511).toBe(384);
  expect(readFileSync(file, "utf8")).not.toContain(apiKey);
  const next = "2".repeat(32);
  device.rotate(Buffer.alloc(32, 3), salt, Buffer.alloc(32, 4), next, () => {});
  device.detach(user);
  device.attach(user, Buffer.alloc(32, 4), next, Date.now() + 60000);
  expect(device.checkKey(user)).toBe(apiKey);
  writeFileSync(join(home, "ai-" + next + ".enc"), "broken");
  expect(device.status(user).credential).toBe("unreadable");
  expect(() => device.save(user, patch)).toThrow();
  expect(device.clear(user).credential).toBe("none");
});
it("accounts for overlapping reservations, revocation and double settlement", () => {
  const route = device.save(user, patch);
  const hold = device.reserve(user, route, 80000000)!;
  expect(device.reserve(user, route, 30000000)).toBeUndefined();
  hold.settle(1);
  hold.settle(1);
  expect(device.status(user).usage.estimatedUsd).toBe("0.000000001");
  device.clear(user);
  expect(device.reserve(user, route, 1)).toBeUndefined();
});
it.each([
  "my api key",
  "my SSN",
  "name@example.com",
  "my password",
  "123 456 7890",
  "my routing number",
  "https://example.org",
  apiKey,
])("withholds sensitive text %#", (q) => {
  expect(sensitive(q)).toBe(true);
  expect(choose("sol", q, "finance").model).toBeUndefined();
});
it("routes common, ambiguous and high-complexity turns separately", () => {
  expect(choose("auto", "What is my net worth?", "finance").reason).toBe("simple");
  expect(choose("auto", "Could you explain my balances?", "finance").model).toBe("luna");
  expect(choose("auto", "Compare allocations for $500", "portfolio").model).toBe("sol");
  expect(choose("auto", "Compare checking vs savings", "finance").model).toBe("terra");
  expect(choose("sol", "Buy MSFT now", "portfolio").model).toBeUndefined();
  expect(catalog("portfolio")).not.toContain("transactions =");
  expect(price("luna", 1200, 100)).toBe(170000);
});
const plan = {
  tool: "holdings",
  also: [],
  parts: [],
  start: "",
  end: "",
  ticker: "",
  account: "",
  merchant: "",
};
function response(payload: unknown) {
  return Response.json({
    status: "completed",
    model: "gpt-6-luna",
    usage: { input_tokens: 1200, output_tokens: 100 },
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: JSON.stringify(payload) }],
      },
    ],
  });
}
function create() {
  const route = device.save(user, patch);
  return new FrontierTurn(device, user, route, { model: "luna", reason: "ambiguous" }, false);
}
it("sends a strict question-only plan, keeps old identifiers out and refuses a second pass by default", async () => {
  const turn = create();
  (global.fetch as jest.Mock).mockResolvedValue(response(plan));
  expect(
    await turn.plan("How many shares?", "portfolio", { tool: "holdings", term: "PRIVATE_ACCOUNT" }),
  ).toEqual(plan);
  await turn.infer(z.object({}), { system: "", message: "private" }, "findings");
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url, opts] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(opts.redirect).toBe("error");
  expect(opts.body).not.toContain("PRIVATE_ACCOUNT");
  expect(JSON.parse(opts.body)).toMatchObject({ store: false, text: { format: { strict: true } } });
  expect(turn.receipt).toMatchObject({
    calls: 1,
    estimatedUsd: "0.00017",
    reservedUsd: "0.00",
    metricsSent: false,
  });
});
it.each([
  { ...plan, tool: "transactions" },
  { ...plan, sql: "invalid" },
  { ...plan, parts: [{ ...plan, phrase: "invented" }] },
])("rejects invalid provider plans %#", async (bad) => {
  const turn = create();
  (global.fetch as jest.Mock).mockResolvedValue(response(bad));
  expect(await turn.plan("How many shares?", "portfolio")).toBeUndefined();
  expect(turn.receipt.error).toBe("format");
});
it.each([401, 403, 429, 503])(
  "sanitizes provider failures and retains uncertain holds %i",
  async (status) => {
    const turn = create();
    (global.fetch as jest.Mock).mockResolvedValue(new Response(apiKey, { status }));
    expect(await turn.plan("My positions?", "portfolio")).toBeUndefined();
    expect(JSON.stringify(turn.receipt)).not.toContain(apiKey);
    expect(Number(turn.receipt.reservedUsd) > 0).toBe(status === 503);
  },
);
it("recycles minimums, charges monthly interest and rejects insufficient payments", () => {
  const loans = [
    { id: "large", principal: new D(1000), apr: new D(12), minimum: new D(40) },
    { id: "small", principal: new D(50), apr: new D(0), minimum: new D(10) },
  ];
  const high = payoff(loans, new D(200), "rate")!,
    small = payoff(loans, new D(200), "balance")!;
  expect(high.first).toBe("large");
  expect(small.first).toBe("small");
  expect(high.balances[1].toNumber()).toBe(860);
  expect(high.interest.lt(small.interest)).toBe(true);
  expect(high.balances.at(-1)?.toNumber()).toBe(0);
  expect(payoff(loans, new D(49), "rate")).toBeUndefined();
  expect(loans[0].principal.toNumber()).toBe(1000);
});
