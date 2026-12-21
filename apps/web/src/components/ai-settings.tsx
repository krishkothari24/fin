import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ChevronDown, Cloud, ExternalLink, KeyRound, LockKeyhole, Monitor, ShieldCheck } from "lucide-react";
import { frontierModels, type AiDeviceStatus, type AiMode, type FrontierModel } from "@fin/shared";
import { api } from "@/lib/api";
import { isLocal } from "@/lib/local";
import { modeNames, useAiDevice } from "@/hooks/use-ai-device";
import { useToast } from "@/hooks/use-toast";
import { FormField } from "@/components/ui/form-field";

const models = Object.keys(frontierModels) as FrontierModel[];
const detail: Record<AiMode, string> = {
  local: "Use Qwen when installed, with built-in fallback. No API spending.",
  auto: "Local for routine lookups, Luna for unclear questions, Terra for comparisons and Sol for complex planning.",
  luna: "Low-cost cloud interpretation for eligible questions.",
  terra: "A mid-priced model for everyday questions and follow-ups.",
  sol: "More reasoning for multi-step scenarios and tradeoffs.",
};
const accountLink = "https://platform.openai.com/api-keys";
const estimate = (v: number) => (v === 0 ? "$0.00" : v < 0.0001 ? "<$0.0001" : "$" + v.toFixed(4));
function ModelPrices() {
  return (
    <details className="rounded-xl border p-3 text-[13px]">
      <summary className="flex cursor-pointer items-center justify-between gap-2">
        Compare model prices
        <ChevronDown size={14} />
      </summary>
      <table className="my-3 w-full text-left text-[12px] tabular-nums">
        <thead>
          <tr className="text-text-muted">
            <th>Model</th>
            <th>Input</th>
            <th>Output</th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => (
            <tr key={m} className="border-t">
              <td className="py-2">{modeNames[m]}</td>
              <td>{"$" + frontierModels[m].input.toFixed(2)}</td>
              <td>{"$" + frontierModels[m].output.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        Standard USD per million tokens. Reasoning counts toward output.{" "}
        <a
          className="text-link"
          href="https://developers.openai.com/api/docs/pricing"
          target="_blank"
          rel="noreferrer"
        >
          OpenAI pricing
        </a>
      </p>
    </details>
  );
}
export function AiSettings() {
  const { personal, status, query } = useAiDevice();
  return (
    <section className="panel space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2">
          <Monitor size={17} className="text-accent" />
          AI routing
        </h2>
        <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] text-text-secondary">
          {status && status.mode !== "local" ? <Cloud size={13} /> : <LockKeyhole size={13} />}
          {modeNames[status?.mode ?? "local"]}
        </span>
      </div>
      {!isLocal && status?.credential === "hosted" ? (
        <HostedRouting key={status.version} status={status} />
      ) : !personal ? (
        <div className="muted space-y-2">
          <p>
            Both assistants can use built-in analysis without an API key.{" "}
            {isLocal ? "You can also run Qwen on this computer." : ""}
          </p>
          {isLocal && (
            <p>
              To use your own OpenAI key, open your{" "}
              <Link className="text-link" to="/settings?tab=profile">
                Personal workspace
              </Link>{" "}
              with bank sandbox mode off. Sample and sandbox data stay separate.
            </p>
          )}
        </div>
      ) : query.error ? (
        <p className="text-danger" role="alert">
          {query.error.message}
        </p>
      ) : status ? (
        <RoutingForm key={status.version + status.credential} status={status} />
      ) : (
        <div className="h-16 animate-pulse rounded-xl bg-bg" />
      )}
    </section>
  );
}
function HostedRouting({ status }: { status: AiDeviceStatus }) {
  const { update } = useAiDevice();
  const [mode, setMode] = useState(status.mode);
  const [metrics, share] = useState(status.shareMetrics);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const { showToast } = useToast();
  return (
    <form
      autoComplete="off"
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        fail("");
        try {
          update(
            await api.put<AiDeviceStatus>("/advisor/routing", {
              mode,
              shareMetrics: mode !== "local" && metrics,
              version: status.version,
            }),
          );
          showToast("AI routing saved");
        } catch {
          fail("Couldn’t save these settings. Refresh and try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField label="Routing mode">
        <select className="input w-full" value={mode} onChange={(e) => setMode(e.target.value as AiMode)}>
          {(["local", "auto", ...models] as AiMode[]).map((m) => (
            <option key={m} value={m}>
              {modeNames[m]}
            </option>
          ))}
        </select>
      </FormField>
      <p className="muted">
        {mode === "local"
          ? "Use Fin’s server calculations without contacting OpenAI."
          : mode === "auto"
            ? "Fin handles routine questions. Luna handles unclear questions, Terra handles comparisons and Sol handles complex planning."
            : detail[mode]}
      </p>
      {mode !== "local" && (
        <>
          <p className="muted">
            The host pays for OpenAI. Your current question, including any personal information you type, can
            be sent with the previous tool name. Leave out account numbers and secrets. OpenAI may retain data
            for abuse monitoring.
          </p>
          <label className="flex gap-2">
            <input type="checkbox" checked={metrics} onChange={(e) => share(e.target.checked)} /> Also share
            selected financial totals and planning priority to rank findings
          </label>
          <label className="flex gap-2">
            <input type="checkbox" required /> I agree to send eligible questions to OpenAI.
          </label>
        </>
      )}
      <button className="primary" disabled={busy}>
        Save AI settings
      </button>
      {error && <p role="alert">{error}</p>}
      <p className="muted">
        {status.usage.month} · {status.usage.calls} API calls · {estimate(Number(status.usage.estimatedUsd))}{" "}
        estimated + {estimate(Number(status.usage.reservedUsd))} reserved of{" "}
        {"$" + (status.monthlyBudgetCents / 100).toFixed(2)}
      </p>
      <ModelPrices />
    </form>
  );
}
function RoutingForm({ status }: { status: AiDeviceStatus }) {
  const { update } = useAiDevice();
  const { showToast } = useToast();
  const [mode, setMode] = useState<AiMode>(status.mode);
  const [remember, saveKey] = useState(status.credential === "device");
  const [numbers, share] = useState(status.shareMetrics);
  const [busy, setBusy] = useState(false);
  const [removing, remove] = useState(false);
  const [message, setMessage] = useState("");
  const [error, fail] = useState("");
  const configured = status.credential === "device" || status.credential === "session";
  const invalid = status.credential === "unreadable";
  const active = mode !== "local";
  const used = Number(status.usage.estimatedUsd),
    pending = Number(status.usage.reservedUsd);
  const total = status.monthlyBudgetCents / 100;
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    fail("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const input = form.elements.namedItem("projectKey") as HTMLInputElement | null;
    const key = input?.value.trim() || undefined;
    if (input) input.value = "";
    // The secret never belongs in React state, query mutations or browser storage.
    void run(async () => {
      const next = await api.put<AiDeviceStatus>("/local/ai", {
        mode,
        remember,
        shareMetrics: active && numbers,
        monthlyBudgetCents: Math.round(Number(data.get("limit")) * 100),
        version: status.version,
        apiKey: key,
      });
      update(next);
      showToast(mode === "local" ? "Cloud routing paused" : "AI routing saved");
    });
  }
  return (
    <form className="space-y-4" onSubmit={save} autoComplete="off">
      <fieldset disabled={busy || invalid} className="min-w-0 space-y-3">
        <legend className="muted mb-3">
          Choose how Ask Fin and the portfolio assistant handle questions. Cloud options use your own OpenAI
          project.
        </legend>
        <FormField label="Routing mode">
          <select className="input w-full" value={mode} onChange={(e) => setMode(e.target.value as AiMode)}>
            <option value="local">Local only</option>
            <option value="auto">Automatic</option>
            {models.map((m) => (
              <option key={m} value={m}>
                {modeNames[m]}
              </option>
            ))}
          </select>
        </FormField>
        <p className="muted">{detail[mode]}</p>
        {(active || configured) && (
          <>
            <div className="min-w-0 space-y-3 rounded-xl border bg-bg/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <div className="flex items-center gap-2 font-medium">
                  <KeyRound size={14} />
                  {configured
                    ? status.credential === "device"
                      ? "Encrypted on this device"
                      : "Key in this session"
                    : "Use your own project"}
                </div>
                <a className="text-link" target="_blank" rel="noreferrer" href={accountLink}>
                  Create a key <ExternalLink size={12} />
                </a>
              </div>
              <FormField label={configured ? "Replace OpenAI key (optional)" : "OpenAI project API key"}>
                <input
                  className="input w-full"
                  type="password"
                  autoComplete="new-password"
                  name="projectKey"
                  placeholder={configured ? "Leave blank to keep the existing key" : "sk-…"}
                  required={!configured}
                  maxLength={515}
                  spellCheck={false}
                  autoCapitalize="none"
                />
              </FormField>
              <p className="muted">
                Use a separate project key for Fin. API usage is billed separately from ChatGPT. Keep your key
                private.
              </p>
              <label className="flex items-start gap-2 text-[13px]">
                <input
                  type="checkbox"
                  className="mt-1 accent-accent"
                  checked={remember}
                  onChange={(e) => saveKey(e.target.checked)}
                />
                <span>
                  Remember the key on this device
                  <span className="muted block">
                    {remember
                      ? "Encrypted with the workspace password and excluded from Fin backups."
                      : "Kept in server memory until lock, expiry or restart. Saving removes any remembered copy."}
                  </span>
                </span>
              </label>
            </div>
            <FormField label="Monthly limit for this installation (USD)">
              <input
                className="input w-full"
                name="limit"
                type="number"
                defaultValue={total}
                min={0.01}
                max={500}
                step={0.01}
                required
              />
            </FormField>
            <p className="muted">
              Fin checks a conservative estimate before each request. Actual charges can differ. Requests with
              unknown cost keep their reservation until the next UTC month.
            </p>
            <ModelPrices />
            {active && (
              <div className="space-y-3">
                <div className="rounded-xl border border-accent/20 bg-accent/5 p-3">
                  <h3 className="flex items-center gap-2 text-[13px] font-medium">
                    <ShieldCheck size={15} className="text-accent" />
                    What leaves this device
                  </h3>
                  <p className="muted mt-2">
                    Cloud requests send your question, the date, assistant type and previous topic to OpenAI.
                    Avoid personal details. Account lists, notes and transaction rows stay local. Fin requests
                    no response storage.{" "}
                    <a
                      href="https://developers.openai.com/api/docs/guides/your-data"
                      target="_blank"
                      rel="noreferrer"
                      className="text-link"
                    >
                      Provider retention rules
                    </a>{" "}
                    still apply.
                  </p>
                </div>
                <label className="flex items-start gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    className="mt-1 accent-accent"
                    checked={numbers}
                    onChange={(e) => share(e.target.checked)}
                  />
                  <span>
                    Also send selected financial totals and planning priority
                    <span className="muted block">
                      Optional second request for ranking verified findings, when explanations are enabled.
                      This can include cash, debt and investment amounts.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-[13px]">
                  <input type="checkbox" className="mt-1 accent-accent" required />
                  <span>I agree to send eligible questions to OpenAI and pay for my API usage.</span>
                </label>
              </div>
            )}
            <button type="submit" className="primary">
              {busy ? "Working…" : "Save AI settings"}
            </button>
          </>
        )}
      </fieldset>
      {(configured || invalid || status.usage.calls > 0) && (
        <div className="space-y-2 border-t pt-3">
          {invalid && (
            <p role="alert" className="text-danger">
              Unable to unlock the saved key. Remove it and add a new one.
            </p>
          )}
          <div className="flex flex-wrap justify-between gap-2 text-[12px]">
            <span>
              {status.usage.month} · {status.usage.calls} API calls
            </span>
            <span>
              {estimate(used)} estimated of {"$" + total.toFixed(2)}
            </span>
          </div>
          <progress
            aria-label="Estimated monthly API spend including reservations"
            className="block h-1.5 w-full accent-accent"
            value={Math.min(total, used + pending)}
            max={total}
          />
          {pending > 0 && (
            <p className="muted">{estimate(pending)} reserved for in-flight or unconfirmed requests.</p>
          )}
          <div className="flex flex-wrap gap-4 pt-2">
            {configured && (
              <button
                type="button"
                className="text-link"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const { available } = await api.post<{ available: FrontierModel[] }>(
                      "/local/ai/check",
                      {},
                    );
                    setMessage(
                      available.length
                        ? "Available models include " + available.map((m) => modeNames[m]).join(", ") + "."
                        : "The project did not list any of Fin’s configured models.",
                    );
                  })
                }
              >
                Check model access
              </button>
            )}
            {(configured || invalid) && (
              <button
                type="button"
                className="text-link text-danger"
                disabled={busy}
                onClick={() => {
                  if (!removing) {
                    remove(true);
                    return;
                  }
                  void run(async () => {
                    update(await api.delete<AiDeviceStatus>("/local/ai"));
                    showToast("Key removed from Fin");
                  });
                }}
              >
                {removing ? "Confirm removal" : "Remove key"}
              </button>
            )}
            {removing && (
              <button type="button" className="text-link" onClick={() => remove(false)}>
                Cancel
              </button>
            )}
          </div>
          {removing && (
            <p className="muted">
              Removes the key from this installation. Revoke it separately in your OpenAI project if needed.
            </p>
          )}
          {message && (
            <p role="status" className="muted">
              {message}
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
