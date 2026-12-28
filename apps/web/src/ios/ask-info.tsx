import type { ModelStatus } from "./ledger";

const availability: Record<ModelStatus, string> = {
  available:
    "Apple Intelligence can match everyday wording to a Fin report. It sees only the current question and whether you’re in portfolio chat. Choose Built-in only to turn it off for this chat.",
  disabled:
    "Turn on Apple Intelligence in iPhone Settings to help Fin understand more ways of asking a question.",
  preparing: "Apple Intelligence is still getting ready. Fin will use it once the model is available.",
  unsupported: "Apple Intelligence for Ask Fin requires a compatible iPhone with iOS 26 or later.",
  unavailable: "Apple Intelligence is currently unavailable on this iPhone.",
};

export function AskInfo({ status }: { status: ModelStatus }) {
  return (
    <div className="grid gap-3 text-[14px] leading-relaxed">
      <p>Fin calculates amounts from your records on this iPhone. Built-in answers work offline.</p>
      <p>{availability[status]}</p>
      <p>Check the report and dates if an answer looks off. Fin only saves questions you pin.</p>
    </div>
  );
}
