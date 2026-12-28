import { useState } from "react";
import { ArrowUpRight, ChevronDown, ChartLine } from "lucide-react";
import { Link } from "react-router";
import { modeNames } from "@/hooks/use-ai-device";
import type { AnswerBody, ChatStep, ChatAnswer, AiReceipt } from "@fin/shared";
import { money, monthName } from "@/lib/format";
import { useScenario } from "@/hooks/use-scenario";
import { LineChart, Line, ResponsiveContainer, XAxis, YAxis } from "recharts";

function Projection({ data }: { data: NonNullable<AnswerBody["projection"]> }) {
  const points = data.series.map((p) => ({ ...p, value: Number(p.value), baseline: Number(p.baseline) }));
  const [n, select] = useState(points.length - 1);
  const point = points[n] ?? points.at(-1)!;
  return (
    <div className="my-3 rounded-xl border bg-bg/45 p-3 text-[13px]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-medium">
          <ChartLine size={15} className="text-accent" />
          {data.title}
        </span>
        <span className="muted">
          {monthName(point.period, true)} {point.period.slice(0, 4)}
        </span>
      </div>
      <div aria-live="polite" className="grid grid-cols-2 gap-2">
        {(
          [
            [data.scenario, "bg-accent", point.value],
            [data.baseline, "bg-success", point.baseline],
          ] as const
        ).map(([label, tint, value]) => (
          <div key={label} className="min-w-0">
            <div className="muted flex items-center gap-1.5">
              <span className={"dot shrink-0 " + tint} />
              {label}
            </div>
            <div className="font-medium tabular-nums [overflow-wrap:anywhere]">{money(value)}</div>
          </div>
        ))}
      </div>
      <div className="my-2 h-32 min-w-0" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={points} margin={{ top: 9, left: 4, right: 4, bottom: 4 }}>
            <XAxis dataKey="period" hide />
            <YAxis domain={["auto", "auto"]} hide />
            <Line
              type="monotone"
              dataKey="value"
              stroke="#87a9ff"
              strokeWidth={2.6}
              isAnimationActive={false}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="baseline"
              stroke="#54d7ac"
              strokeDasharray="4 4"
              strokeWidth={1.7}
              isAnimationActive={false}
              dot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <input
        aria-label="Projection month"
        className="w-full accent-accent"
        type="range"
        value={n}
        min={0}
        max={points.length - 1}
        step={1}
        onChange={(e) => select(+e.target.value)}
        aria-valuetext={point.period + " " + money(point.value)}
      />
      <div className="muted flex justify-between">
        <span>{points[0].period}</span>
        <span>{points.at(-1)!.period}</span>
      </div>
    </div>
  );
}
export function ResultCard({
  step,
  index,
  count,
  describe,
}: {
  step: ChatStep;
  index: number;
  count: number;
  describe?: string;
}) {
  const { setScenario } = useScenario();
  const [more, setMore] = useState(false);
  const show = step.evidence.slice(0, more ? undefined : count > 1 ? 3 : 5);
  const extra = step.evidence.length - (count > 1 ? 3 : 5);
  const title = step.plan.tool.replace(/[A-Z]/g, (c) => " " + c.toLowerCase());
  return (
    <div className="mb-4 min-w-0 [overflow-wrap:anywhere]">
      {count > 1 && (
        <div className="mb-1 text-[12px] font-medium capitalize text-accent">
          {index + 1} · {title}
        </div>
      )}
      <p className="mb-1.5 text-[14px] leading-relaxed">{step.answer}</p>
      {step.detail && <p className="muted">{step.detail}</p>}
      {step.projection && <Projection data={step.projection} />}
      {!!show.length && (
        <div className="my-3 divide-y overflow-hidden rounded-xl border bg-bg/40">
          {show.map((e, j) => (
            <Link
              key={j}
              className="row px-3 py-2.5 hover:bg-surface-hover"
              to={e.href}
              onClick={() => {
                if (step.scenario) setScenario(step.scenario);
              }}
            >
              <div className="min-w-0">
                <p className="text-[13px] font-medium first-letter:uppercase">{e.title}</p>
                <p className="muted">{e.label}</p>
              </div>
              <span className="inline-flex max-w-[48%] shrink-0 items-center gap-1 text-right text-[13px] font-medium tabular-nums">
                <span>{e.value}</span>
                <ArrowUpRight className="shrink-0 text-accent" size={13} />
              </span>
            </Link>
          ))}
          {extra > 0 && (
            <button
              type="button"
              onClick={() => setMore(!more)}
              aria-expanded={more}
              className="text-link w-full justify-center py-2"
            >
              {more ? "Show less" : "Show " + extra + " more"}
              <ChevronDown size={14} className={more ? "rotate-180" : ""} />
            </button>
          )}
        </div>
      )}
      {step.scenario && (
        <Link
          className="text-link mb-1"
          to="/investments?tab=allocation"
          onClick={() => setScenario(step.scenario!)}
        >
          Open contribution scenario →
        </Link>
      )}
      {describe && !(import.meta.env.MODE === "ios" && step.detail?.includes(describe)) && (
        <p className="mt-1 text-[11px] text-text-muted">{describe}</p>
      )}
    </div>
  );
}
const errors: Record<NonNullable<AiReceipt["error"]>, string> = {
  limit: "The next cloud request would exceed your estimated monthly limit.",
  credentials: "The API key was rejected. Replace it in AI settings.",
  access: "The route or model is unavailable. Check model access in AI settings.",
  rate: "The provider reported a rate or account limit.",
  timeout: "The provider timed out. The estimate stays reserved until the month ends.",
  provider: "The provider was unavailable.",
  format: "The model response failed validation.",
  storage: "Fin could not update the usage meter.",
};
const reasons: Record<AiReceipt["reason"], string> = {
  local: "Local only",
  simple: "Routine lookup handled by Fin",
  ambiguous: "Interpreting the question",
  complex: "Multi-step analysis",
  manual: "Selected model",
  sensitive: "Sensitive text withheld from OpenAI",
  stale: "Route changed or unavailable. Used built-in analysis.",
  blocked: "Read-only restriction",
};
function RouteReceipt({ receipt: r }: { receipt: AiReceipt }) {
  return (
    <div className="mt-1 text-[11px] leading-relaxed text-text-muted">
      {reasons[r.reason]}
      {r.calls > 0 &&
        r.model &&
        " · " +
          modeNames[r.model] +
          " · " +
          r.calls +
          " API call" +
          (r.calls === 1 ? "" : "s") +
          " · " +
          r.inputTokens +
          " in / " +
          r.outputTokens +
          " out · ~$" +
          r.estimatedUsd}
      {Number(r.reservedUsd) > 0 && " · $" + r.reservedUsd + " reserved"}
      {r.metricsSent && " · Shared selected findings"}
      {r.error && (
        <p className="mt-1 text-[12px] text-text-secondary">
          {errors[r.error]} {r.metricsSent ? "Showing verified calculations." : "Fin used its own analysis."}
        </p>
      )}
    </div>
  );
}
function reportName({ plan }: ChatAnswer) {
  const labels: Partial<Record<typeof plan.tool, string>> = {
    overview: "Cash flow",
    worth: "Net worth",
    spending: "Spending",
    income: "Income",
    transactions: "Transactions",
    balances: "Balances",
    bills: "Upcoming bills",
    goals: "Goals",
    budgets: "Budgets",
    holdings: "Holdings",
    performance: "Investment returns",
    activity: "Investment activity",
    allocation: "Portfolio mix",
  };
  const category = plan.focus ?? plan.category?.replaceAll("_", " ").toLowerCase();
  return plan.term ?? (category ? category[0].toUpperCase() + category.slice(1) : labels[plan.tool]);
}

export function ResultSteps({ result, requested }: { result: ChatAnswer; requested?: boolean }) {
  const steps = [result, ...(result.steps ?? [])];
  const summary = result.synthesis;
  const calculations = (
    <>
      {summary && (
        <div className="mb-4 rounded-xl border border-accent/20 bg-accent/5 p-3 text-[13px] leading-relaxed [overflow-wrap:anywhere]">
          <div className="mb-1 font-medium text-accent">
            {result.plan.explain
              ? "How I calculated this"
              : summary.generated
                ? result.routing?.metricsSent && !result.routing.error
                  ? "OpenAI synthesis"
                  : "Local synthesis"
                : steps.length > 1
                  ? "Comparison"
                  : "What stands out"}
            {steps.length > 1 ? " · " + summary.sources.join(" + ") : ""}
          </div>
          {summary.text}
        </div>
      )}
      {steps.map((s, i) => (
        <ResultCard
          key={i}
          step={s}
          count={steps.length}
          index={i}
          describe={i === 0 ? result.interpretation : undefined}
        />
      ))}
    </>
  );
  return (
    <>
      {requested && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-accent">
          {result.engine === "Apple Intelligence" ? (
            <>
              <span>{reportName(result)}</span> · <span>Interpreted with Apple Intelligence</span>
            </>
          ) : (
            "Built-in answer"
          )}
        </div>
      )}
      {result.narrative ? (
        <>
          <p className="mb-3 whitespace-pre-wrap text-[15px] leading-relaxed [overflow-wrap:anywhere]">
            {result.narrative}
          </p>
          {steps.some((s) => s.plan.tool !== "help") && (
            <details className="mb-3 rounded-xl border border-border-subtle bg-bg/30 px-3 py-2">
              <summary className="cursor-pointer text-[13px] font-medium text-accent">
                View calculations and sources
              </summary>
              <div className="mt-3">{calculations}</div>
            </details>
          )}
        </>
      ) : (
        calculations
      )}
      {(import.meta.env.MODE !== "ios" || result.routing) && (
        <div className="text-[11px] text-text-muted">
          {result.engine} · {steps.map((s) => s.plan.tool).join(" + ")} · Read only
        </div>
      )}
      {result.routing && <RouteReceipt receipt={result.routing} />}
    </>
  );
}
