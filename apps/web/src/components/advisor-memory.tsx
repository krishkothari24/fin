import { useState } from "react";
import { useMemory } from "@/hooks/use-memory";
import { Bookmark, Settings2, X, RotateCcw } from "lucide-react";
import { defaultAdvisorPreferences, type AdvisorPreferences, type ChatScope } from "@fin/shared";

import { Modal } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";

type Patch = Partial<Omit<AdvisorPreferences, "favorites">>;
type NumberKey = Exclude<keyof AdvisorPreferences, "favorites" | "priority" | "avoidLosses" | "explanations">;
const fields: [NumberKey, string, number, number, number][] = [
  ["reserveMonths", "Cash reserve · months", 0, 36, 0.25],
  ["monthlySavings", "Monthly savings floor · $", 0, 999999999, 0.01],
  ["contribution", "Monthly investment · $", 0, 999999999, 0.01],
  ["horizonYears", "Investment horizon · years", 1, 50, 1],
  ["annualReturn", "Annual growth assumption · %", -50, 50, 0.01],
  ["singleStockLimit", "Single-stock limit · %", 1, 100, 0.01],
  ["shortTermRate", "Short-term tax rate · %", 0, 100, 0.01],
  ["longTermRate", "Long-term tax rate · %", 0, 100, 0.01],
];
function MemoryForm({
  original,
  patch,
  onDone,
}: {
  original: AdvisorPreferences;
  patch?: Patch;
  onDone?: () => void;
}) {
  const { save } = useMemory();
  const [reset, setReset] = useState(false);
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState<AdvisorPreferences>({ ...original, ...patch });
  return (
    <form
      key={revision}
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const next = { ...draft };
        for (const [key] of fields) {
          const raw = String(data.get(key) ?? "");
          if (key === "monthlySavings" || key === "contribution") next[key] = raw;
          else if (key === "shortTermRate" || key === "longTermRate")
            next[key] = raw === "" ? null : Number(raw);
          else next[key] = Number(raw);
        }
        try {
          await save.mutateAsync(next);
          setDraft(next);
          setReset(false);
          onDone?.();
        } catch {
          /* Inline message below. */
        }
      }}
    >
      {patch && (
        <p className="rounded-lg bg-accent/10 p-3 text-[13px] text-accent">
          Review the highlighted fields. Nothing changes until you save.
        </p>
      )}
      <FormField label="Planning priority">
        <select
          className={"input w-full " + (patch?.priority ? "ring-1 ring-accent" : "")}
          value={draft.priority}
          onChange={(e) => setDraft({ ...draft, priority: e.target.value as AdvisorPreferences["priority"] })}
        >
          <option value="balanced">Balanced</option>
          <option value="reserves">Cash reserves</option>
          <option value="debt">Paying down debt</option>
          <option value="investing">Investing</option>
        </select>
      </FormField>
      <div className="grid gap-3 min-[440px]:grid-cols-2">
        {fields.map(([key, label, min, max, step]) => (
          <FormField key={key} label={label}>
            <input
              className={"input min-w-0 w-full " + (patch?.[key] !== undefined ? "ring-1 ring-accent" : "")}
              type="number"
              name={key}
              min={min}
              max={max}
              step={step}
              defaultValue={draft[key] ?? ""}
              required={!key.endsWith("Rate")}
              placeholder="Optional"
              inputMode="decimal"
            />
          </FormField>
        ))}
      </div>
      <p className="muted">
        Values are planning assumptions. Growth starts at 0%. Leave tax rates blank to see gains and losses
        without a tax estimate. The stock limit applies to the minimum-gap strategy.
      </p>
      <label className="flex items-start gap-2 text-[13px]">
        <input
          className="mt-1"
          type="checkbox"
          checked={draft.avoidLosses}
          onChange={(e) => setDraft({ ...draft, avoidLosses: e.target.checked })}
        />
        Skip tickers with potential taxable losses when modeling deposits
      </label>
      <label className="flex items-start gap-2 text-[13px]">
        <input
          className="mt-1"
          type="checkbox"
          checked={draft.explanations}
          onChange={(e) => setDraft({ ...draft, explanations: e.target.checked })}
        />
        Use the selected model to rank verified findings
      </label>
      <p className="muted">
        Fin uses your priority to highlight relevant results. Sending totals to OpenAI requires separate
        permission in AI routing. Disabling this option keeps comparisons and calculation explanations
        available.
      </p>
      {!!draft.favorites.length && (
        <div>
          <h3 className="mb-2 text-[13px] font-medium">Saved questions</h3>
          {draft.favorites.map((item, i) => (
            <div key={i} className="row border-t py-2 text-[13px]">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <div className="muted capitalize">{item.scope}</div>
                {item.question}
              </div>
              <button
                type="button"
                className="btn !p-2"
                aria-label={"Remove saved question " + (i + 1)}
                onClick={() => setDraft({ ...draft, favorites: draft.favorites.filter((_, j) => i !== j) })}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      {save.error && (
        <p role="alert" className="text-danger">
          {save.error.message}
        </p>
      )}
      {reset && (
        <p className="muted">
          Defaults restored in this draft. Save to clear your preferences and all pinned questions.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <button
          disabled={save.isPending}
          className="text-link"
          type="button"
          onClick={() => {
            setDraft(defaultAdvisorPreferences);
            setReset(true);
            setRevision((v) => v + 1);
          }}
        >
          <RotateCcw size={13} />
          Clear memory
        </button>
        <button disabled={save.isPending} className="primary">
          {save.isPending ? "Saving…" : "Save memory"}
        </button>
      </div>
    </form>
  );
}

const description =
  "Both assistants use these assumptions. Pinned questions stay in this workspace and are included in backups.";
export function MemoryEditor({ patch, onDone }: { patch?: Patch; onDone?: () => void }) {
  const { query } = useMemory();
  if (query.error)
    return (
      <p role="alert" className="text-danger">
        {query.error.message}
      </p>
    );
  if (!query.data) return <div className="h-48 animate-pulse rounded-lg bg-bg" />;
  return <MemoryForm original={query.data} patch={patch} onDone={onDone} />;
}
export function MemoryTab() {
  return (
    <section className="panel p-5">
      <h2 className="flex items-center gap-2">
        <Settings2 size={16} />
        Assistant memory
      </h2>
      <p className="muted my-3">{description}</p>
      <MemoryEditor />
    </section>
  );
}
export function MemoryDialog({ patch, close }: { patch?: Patch; close: () => void }) {
  return (
    <Modal
      title="Assistant memory"
      description={description}
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <MemoryEditor patch={patch} onDone={close} />
    </Modal>
  );
}
export function PinQuestion({ scope, question }: { scope: ChatScope; question: string }) {
  const { query, save } = useMemory();
  const current = query.data;
  if (!current) return null;
  const found = current.favorites.find((f) => f.scope === scope && f.question === question);
  const full = !found && current.favorites.length >= 12;
  return (
    <>
      <button
        type="button"
        className="text-link"
        aria-pressed={!!found}
        disabled={save.isPending || full}
        onClick={() => {
          const favorites = found
            ? current.favorites.filter((f) => f !== found)
            : [...current.favorites, { scope, question }];
          save.mutate({ ...current, favorites });
        }}
      >
        <Bookmark size={13} fill={found ? "currentColor" : "none"} />
        {found ? "Unpin question" : full ? "12 saved · edit Memory" : "Pin question"}
      </button>
      {save.error && (
        <p role="alert" className="text-danger">
          {save.error.message}
        </p>
      )}
    </>
  );
}
