import type { ModelStatus } from "./ledger";
import type { CloudStatus } from "./ask-context";

const availability: Record<ModelStatus, string> = {
  available:
    "On iPhone writes an answer using your question, relevant financial summaries and the last exchange. Merchant summaries stay on this iPhone. Quick reports uses Apple Intelligence only to select a report.",
  disabled:
    "Turn on Apple Intelligence in iPhone Settings to help Fin understand more ways of asking a question.",
  preparing: "Apple Intelligence is still getting ready. Fin will use it once the model is available.",
  unsupported: "Apple Intelligence for Ask Fin requires a compatible iPhone with iOS 26 or later.",
  unavailable: "Apple Intelligence is currently unavailable on this iPhone.",
};

export function AskInfo({ status, cloud }: { status: ModelStatus; cloud?: CloudStatus }) {
  return (
    <div className="grid gap-3 text-[14px] leading-relaxed">
      <p>Fin calculates figures on this iPhone. Built-in answers work offline without AI.</p>
      <p>{availability[status]}</p>
      {cloud && cloud !== "off" && (
        <p>
          Apple Private Cloud Compute is optional. You review the exact question, selected figures and any
          previous exchange before each send. You can cancel without sharing.
        </p>
      )}
      <p>AI can make mistakes. Check the dates and figures. Fin saves only the questions you pin.</p>
    </div>
  );
}
