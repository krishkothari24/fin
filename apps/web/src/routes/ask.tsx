import { modeNames, useAiDevice } from "@/hooks/use-ai-device";
import { useMemory } from "@/hooks/use-memory";
import { useAuth } from "@/hooks/use-auth";
import { MemoryDialog, PinQuestion } from "@/components/advisor-memory";
import { ResultSteps } from "@/components/advisor-result";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams, useLocation } from "react-router";
import {
  ArrowUp,
  ArrowUpRight,
  ChartNoAxesCombined,
  RotateCcw,
  Sparkles,
  LoaderCircle,
  SlidersHorizontal,
  Bookmark,
} from "lucide-react";
import type { ChatScope, ChatAnswer, AiMode } from "@fin/shared";
import { api } from "@/lib/api";

const prompts = {
  finance: [
    "How am I doing this month?",
    "Review the monthly close for last month",
    "Show purchases over $100 last month",
    "Which bills are due?",
    "How much can I invest and how would I allocate it?",
    "Project my savings if I cut spending by $100 a month",
  ],
  portfolio: [
    "How concentrated is my portfolio?",
    "Review tax losses",
    "Compare allocations for $500",
    "Compare my Roth and brokerage returns last month",
    "Project $300 a month at 5% for 10 years",
    "How did my investments perform last month?",
  ],
};
type Turn = { question: string; result?: ChatAnswer; error?: string };
export function AskRoute() {
  const [params] = useSearchParams();
  const { state } = useLocation();
  return (
    <div className="mx-auto max-w-[850px]">
      <div className="heading">
        <h1>Ask Fin</h1>
        <Link className="btn" to="/investments?tab=ask">
          <ChartNoAxesCombined size={16} />
          Portfolio chat
        </Link>
      </div>
      <Chat
        scope="finance"
        initial={typeof state?.question === "string" ? state.question : (params.get("q") ?? "")}
      />
    </div>
  );
}

export function Chat({ scope, initial = "" }: { scope: ChatScope; initial?: string }) {
  const { session } = useAuth();
  const memory = useMemory();
  const device = useAiDevice();
  const config = device.status;
  const [selected, select] = useState<AiMode | null>(null);
  const modes: AiMode[] =
    config?.mode === "auto"
      ? ["auto", "local", "luna", "terra", "sol"]
      : config && config.mode !== "local"
        ? [config.mode, "local"]
        : ["local"];
  const choice = selected && modes.includes(selected) ? selected : modes[0];
  const route = choice !== "local" && config?.version ? { mode: choice, version: config.version } : undefined;
  const log = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<ChatAnswer["pendingPreference"]>();
  const saved = memory.query.data?.favorites.filter((f) => f.scope === scope) ?? [];
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState(initial);
  const [busy, setBusy] = useState(false);
  const latest = useRef<HTMLDivElement>(null);
  const portfolio = scope === "portfolio";
  const last = turns.findLast((t) => t.result)?.result;
  useEffect(() => {
    const area = log.current;
    if (!area || !turns.length) return;
    if (busy) area.scrollTop = area.scrollHeight;
    else if (latest.current)
      area.scrollTop += latest.current.getBoundingClientRect().top - area.getBoundingClientRect().top - 16;
  }, [turns, busy]);
  async function ask(text: string) {
    if (!text.trim() || busy) return;
    const next = { question: text.trim() };
    setQuestion("");
    setBusy(true);
    setTurns((prev) => [...prev, next]);
    try {
      const history = turns
        .flatMap((t) => (t.result && t.result.plan.tool !== "help" ? [t.result.plan] : []))
        .slice(-6);
      const result = await api.post<ChatAnswer>("/advisor", {
        ...next,
        scope,
        previous: last?.plan,
        history,
        recent: session?.user.localTrial
          ? turns
              .filter((t) => !!t.result)
              .slice(-3)
              .map((t) => ({
                question: t.question,
                reply: (t.result?.narrative ?? t.result?.answer ?? "").slice(0, 1000),
              }))
          : undefined,
        route,
      });
      if (route) void device.refresh();
      setTurns((prev) => [...prev.slice(-40, -1), { ...next, result }]);
    } catch (e) {
      setTurns((prev) => [...prev.slice(0, -1), { ...next, error: (e as Error).message }]);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="panel mx-auto flex min-h-[460px] max-w-[850px] flex-col"
      style={{ height: portfolio ? "calc(100dvh - 225px)" : "calc(100dvh - 165px)" }}
    >
      {editing && (
        <MemoryDialog
          patch={Object.keys(editing).length ? editing : undefined}
          close={() => setEditing(undefined)}
        />
      )}
      <div className="row flex-wrap border-b px-4 py-3 sm:px-5 sm:py-4">
        <span className="inline-flex items-center gap-2 font-semibold">
          <Sparkles size={16} className="text-accent" />
          {portfolio ? "Portfolio assistant" : "Finance assistant"}
        </span>
        <div className="flex flex-wrap gap-4">
          <button className="text-link" onClick={() => setEditing({})}>
            <SlidersHorizontal size={14} />
            Memory
          </button>
          <button className="text-link" disabled={busy || !turns.length} onClick={() => setTurns([])}>
            <RotateCcw size={13} />
            New chat
          </button>
        </div>
      </div>
      <div
        ref={log}
        className="min-h-0 flex-1 overflow-auto overscroll-contain px-4 py-5 sm:px-7"
        role="log"
        aria-live="polite"
      >
        {!turns.length ? (
          <div className="mx-auto grid min-h-full max-w-[580px] content-center gap-4">
            <div className="mx-auto grid size-12 place-items-center rounded-2xl border border-accent/25 bg-accent/10 text-accent">
              <Sparkles />
            </div>
            <h2 className="text-center text-xl">
              {portfolio ? "What would you like to explore?" : "What would you like to know?"}
            </h2>
            {!!saved.length && (
              <div className="mb-5 space-y-2">
                <div className="muted">Pinned in this workspace</div>
                {saved.map((s) => (
                  <button
                    type="button"
                    key={s.question}
                    onClick={() => ask(s.question)}
                    className="flex w-full min-w-0 items-center gap-2 rounded-xl border border-accent/25 bg-accent/5 px-3 py-2.5 text-left text-[13px] hover:border-accent"
                  >
                    <Bookmark size={13} className="shrink-0 text-accent" />
                    <span className="[overflow-wrap:anywhere]">{s.question}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {prompts[scope].map((t) => (
                <button
                  className="row rounded-xl border bg-white/2 p-3 text-left hover:border-accent/50"
                  key={t}
                  onClick={() => ask(t)}
                >
                  {t}
                  <ArrowUpRight size={15} className="shrink-0 text-text-muted" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map(({ question: q, result: r, error }, i) => (
            <div
              className="mb-5 grid min-w-0 grid-cols-1 gap-4 scroll-mt-4"
              key={i}
              ref={i === turns.length - 1 ? latest : undefined}
            >
              <div className="max-w-[85%] whitespace-pre-wrap justify-self-end rounded-2xl rounded-br-sm bg-accent/15 px-4 py-3 text-[14px] break-words">
                {q}
              </div>
              {r && (
                <div className="min-w-0 max-w-[680px]">
                  <ResultSteps result={r} />
                  <div className="mt-2 flex flex-wrap gap-3">
                    {r.pendingPreference && (
                      <button className="btn" type="button" onClick={() => setEditing(r.pendingPreference)}>
                        Review memory change
                      </button>
                    )}
                    {r.plan.tool !== "help" && <PinQuestion scope={scope} question={q} />}
                  </div>
                </div>
              )}
              {error && (
                <button className="text-left text-danger" onClick={() => ask(q)}>
                  {error} · Retry
                </button>
              )}
            </div>
          ))
        )}
        {busy ? (
          <p className="muted inline-flex items-center gap-2">
            <LoaderCircle className="animate-spin" size={15} />
            {session?.user.localTrial ? "Working on your answer on this Mac…" : "Checking your records…"}
          </p>
        ) : (
          last && (
            <div className="flex flex-wrap gap-2">
              {last.followUps.map((t) => (
                <button key={t} className="text-link rounded-full border px-3 py-1.5" onClick={() => ask(t)}>
                  {t}
                </button>
              ))}
            </div>
          )
        )}
      </div>
      <div className="border-t px-3 pb-3 pt-2 sm:px-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
          {modes.length > 1 ? (
            <label className="inline-flex items-center gap-2 text-text-secondary">
              Route
              <select
                aria-label="Assistant route"
                disabled={busy}
                className="max-w-44 rounded-lg border bg-bg px-2 py-1 text-[12px]"
                value={choice}
                onChange={(e) => select(e.target.value as AiMode)}
              >
                {modes.map((m) => (
                  <option key={m} value={m}>
                    {modeNames[m]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="text-text-muted">
              {session?.user.localTrial
                ? last?.narrative
                  ? "Qwen 3.5 9B · On this Mac"
                  : "On this Mac · Cloud AI off"
                : "No OpenAI requests"}
            </span>
          )}
          <Link to="/settings?tab=assistant" className="text-link">
            AI settings <ArrowUpRight size={12} />
          </Link>
        </div>
        {route && (
          <p className="mb-2 text-[12px] text-text-muted">
            {choice === "auto" ? "Some questions go to OpenAI." : "Eligible questions go to OpenAI."}
            {config?.shareMetrics ? " Selected totals can be shared." : ""} Choose {modeNames.local} to keep
            questions out of OpenAI.
          </p>
        )}
        <form
          className="row rounded-xl border bg-bg p-2 pl-4 focus-within:border-accent"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <textarea
            rows={1}
            className="min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[14px] outline-none [field-sizing:content] max-h-28"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask(question);
              }
            }}
            aria-label="Question"
            maxLength={600}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              session?.user.localTrial
                ? portfolio
                  ? "Ask about your holdings, risks or a scenario…"
                  : "Ask about your finances or follow up…"
                : portfolio
                  ? "Ask about a ticker, targets or losses…"
                  : "Ask about a merchant, date, time or amount…"
            }
          />
          <button className="primary !p-2" disabled={!question.trim() || busy} aria-label="Send question">
            <ArrowUp size={17} />
          </button>
        </form>
        <p className="mt-2 text-center text-[11px] text-text-muted">
          {portfolio
            ? "Planning estimates only. Verify tax lots with your broker."
            : "Fin can read your records. It can’t move money or place trades."}{" "}
          Fin saves only pinned questions.
        </p>
      </div>
    </section>
  );
}
