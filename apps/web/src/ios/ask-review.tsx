import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Cloud, Smartphone } from "lucide-react";
import { PhoneSheet } from "./sheet";
import { Link } from "react-router";
import { unverifiedFigures, type AnswerInput, type GeneratedAnswer } from "./ask-context";

export type ModelTurn = { reply: GeneratedAnswer; input: AnswerInput; month: string };

export function ModelResult({ turn }: { turn: ModelTurn }) {
  const { reply, input } = turn;
  const remote = reply.model === "cloud";
  const Icon = remote ? Cloud : Smartphone;
  const warning = unverifiedFigures(reply.text, input).length > 0;
  const sources = [
    ["Bank balances", "Accounts", "/accounts"],
    ["Pending activity", "Pending charges", "/transactions?report=pending"],
    ["Posted cash flow", "Monthly report", "/report?month=" + turn.month],
    ["Categories", "Monthly report", "/report?month=" + turn.month],
    ["Holdings", "Holdings", "/investments"],
    ["Investment performance", "Monthly report", "/report?month=" + turn.month],
    ["Bills", "Bills", "/recurring"],
    ["Net worth", "Net worth", "/net-worth"],
    ["Goals", "Goals", "/goals"],
    ["Budget", "Budgets", "/budgets"],
  ];
  const links = new Map(
    sources
      .filter(([field]) => input.reports.some((r) => r.startsWith(field)))
      .map(([, name, url]) => [name, url]),
  );
  return (
    <article className="grid gap-3">
      <strong className="inline-flex items-center gap-1.5 text-sm text-accent">
        <Icon size={16} aria-hidden /> {remote ? "Apple Private Cloud Compute" : "On iPhone"}
      </strong>
      {warning && (
        <p role="status" className="rounded-xl bg-alert/10 p-3 text-sm font-medium">
          Some numbers in this answer aren’t in the source figures. Check the details below before using them.
        </p>
      )}
      <div className="whitespace-pre-wrap text-[16px] leading-relaxed [overflow-wrap:anywhere]">
        {reply.text}
      </div>
      {links.size > 0 && (
        <div className="flex flex-wrap gap-2">
          {[...links].map(([name, url]) => (
            <Link
              key={url}
              className="text-link inline-flex min-h-11 items-center rounded-full border px-3 text-sm"
              to={url}
            >
              {name}
            </Link>
          ))}
        </div>
      )}
      <details open={warning} className="rounded-xl border p-3 text-[14px]">
        <summary className="font-semibold">{remote ? "What you shared" : "Figures used"}</summary>
        <p className="mt-2">AI can make mistakes. Check the dates and figures before making decisions.</p>
        {[...input.reports, input.previousExchange].filter(Boolean).map((text, i) => (
          <p className="mt-3 whitespace-pre-wrap border-t pt-3 tabular-nums [overflow-wrap:anywhere]" key={i}>
            {text}
          </p>
        ))}
      </details>
    </article>
  );
}

export function AskReview({
  input,
  nearLimit,
  close,
  send,
}: {
  input: AnswerInput;
  nearLimit: boolean;
  close: () => void;
  send: (approved: AnswerInput) => void;
}) {
  const [selected, setSelected] = useState(() => input.reports.map(() => true));
  const [includePrevious, setPrevious] = useState(false);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <PhoneSheet
        title="Ask with Private Cloud Compute"
        closeLabel="Cancel request"
        dismiss={close}
        footer={
          <button
            type="button"
            className="primary w-full"
            onClick={() =>
              send({
                ...input,
                reports: input.reports.filter((_, i) => selected[i]),
                previousExchange: includePrevious ? input.previousExchange : undefined,
              })
            }
          >
            Send once to Apple
          </button>
        }
      >
        <section className="grid gap-4 p-4 text-[15px] leading-relaxed">
          <p>
            Apple will process this {input.scope} question and the checked details to generate one answer.
            Uncheck anything you want to keep on your iPhone.
          </p>
          {nearLimit && <p role="status">You’re close to Apple’s daily limit.</p>}
          <div className="rounded-xl bg-accent/10 p-3 font-medium [overflow-wrap:anywhere]">
            {input.question}
          </div>
          {input.reports.map((r, i) => (
            <label key={i} className="flex items-start gap-3 border-t pt-3">
              <input
                className="mt-1 size-5 shrink-0 accent-accent"
                type="checkbox"
                checked={selected[i]}
                onChange={(e) => {
                  const on = e.target.checked;
                  setSelected((v) => v.map((b, n) => (n === i ? on : b)));
                }}
              />
              <span className="whitespace-pre-wrap tabular-nums [overflow-wrap:anywhere]">{r}</span>
            </label>
          ))}
          {input.previousExchange && (
            <label className="flex items-start gap-3 border-t pt-3">
              <input
                type="checkbox"
                className="mt-1 size-5 shrink-0 accent-accent"
                checked={includePrevious}
                onChange={(e) => setPrevious(e.target.checked)}
              />
              <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{input.previousExchange}</span>
            </label>
          )}
          <button type="button" className="text-link justify-self-start" onClick={close}>
            Cancel without sending
          </button>
        </section>
      </PhoneSheet>
    </Dialog.Root>
  );
}
