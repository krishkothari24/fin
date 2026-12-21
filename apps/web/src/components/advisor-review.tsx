import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ArrowUpRight, ChevronDown, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { AdvisorReview } from "@fin/shared";

export function AdvisorReviewStrip() {
  const review = useQuery({
    queryKey: ["advisor", "review"],
    queryFn: () => api.get<AdvisorReview>("/advisor/review"),
    staleTime: 30000,
    refetchOnMount: "always",
  });
  if (review.isError)
    return (
      <button className="text-link mb-4" onClick={() => void review.refetch()}>
        Retry financial review
      </button>
    );
  if (!review.data?.findings.length) return null;
  const { findings, date } = review.data;
  const feature = findings.find((f) => f.kind === "spike" || f.kind === "recurring") ?? findings[0];
  return (
    <details className="panel group mb-5 overflow-hidden">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
        <span className="inline-flex items-center gap-2 text-[13px] font-medium">
          <Sparkles size={15} className="text-accent" />
          Financial review
        </span>
        <span className="muted min-w-0 flex-1 truncate">
          {feature.title} · {feature.value}
        </span>
        <span className="text-link">
          {findings.length} checks
          <ChevronDown size={14} className="group-open:rotate-180" />
        </span>
      </summary>
      <div className="border-t px-4">
        <p className="muted py-3">
          Updated from your records through {formatDate(date)}. Unusual charges and changes are signals to
          check.
        </p>
        {findings.map((f, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 border-t py-3">
            <Link to={f.href} className="row min-w-0 flex-1 text-[13px] hover:text-accent">
              <div className="min-w-0">
                <div className="truncate font-medium">{f.title}</div>
                <div className="muted">{f.label}</div>
              </div>
              <div className="flex items-center gap-2 text-right text-[12px] tabular-nums [overflow-wrap:anywhere]">
                {f.value}
                <ArrowUpRight size={13} />
              </div>
            </Link>
            <Link
              to="/ask"
              state={{ question: f.question }}
              className="btn !py-1"
              aria-label={"Ask about " + f.title}
            >
              Ask
            </Link>
          </div>
        ))}
        <Link to="/ask" state={{ question: "Run my monthly financial review" }} className="text-link my-3">
          Explore my review <ArrowUpRight size={14} />
        </Link>
      </div>
    </details>
  );
}
