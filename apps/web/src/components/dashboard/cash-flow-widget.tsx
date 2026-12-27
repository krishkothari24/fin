import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { Link } from "react-router";
import { ArrowUpRight, ChartNoAxesCombined, ChevronDown, Expand, X } from "lucide-react";
import { Sankey } from "@/components/cash-flow/sankey";
import { FlowDetails } from "@/components/cash-flow/details";
import type { FlowNode, Grouping } from "@/lib/cash-flow";
import { currentMonth, monthName } from "@/lib/format";
import { useReview } from "@/lib/queries";

export function CashFlowWidget({
  month = currentMonth(),
  report = false,
}: {
  month?: string;
  report?: boolean;
}) {
  const { data: review, isError } = useReview(month);
  const [grouping, setGrouping] = useState<Grouping>("category");
  const [selected, select] = useState<FlowNode>();
  const [expanded, expand] = useState(false);
  const group = (
    <label className="relative flex items-center">
      <select
        aria-label="Group cash flow"
        className="min-h-[34px] appearance-none rounded-[9px] border border-control bg-surface pr-8 pl-3 text-[12.5px] font-medium hover:bg-surface-hover"
        value={grouping}
        onChange={(e) => setGrouping(e.target.value as Grouping)}
      >
        <option value="category">By category</option>
        <option value="merchant" disabled={!review?.flows}>
          By merchant
        </option>
      </select>
      <ChevronDown size={14} className="pointer-events-none absolute right-2.5" />
    </label>
  );
  return (
    <section className="panel p-3.5 sm:px-6 sm:py-5" aria-label="Cash flow">
      <div className="row mb-2 gap-1 sm:mb-5">
        <h2>
          {report ? (
            import.meta.env.MODE === "ios" ? "Flow map" : "Sankey"
          ) : (
            <Link
              className="inline-flex items-center gap-1.5 whitespace-nowrap hover:text-accent"
              to={"/cash-flow?month=" + month}
            >
              Cash flow <ArrowUpRight size={16} className="text-text-muted max-[355px]:hidden" />
            </Link>
          )}
        </h2>
        {!!review?.hasData && (
          <div className="flex items-center gap-1.5">
            {group}
            <Dialog.Root open={expanded} onOpenChange={expand}>
              <Dialog.Trigger
                aria-label="Expand cash flow"
                title="Expand cash flow"
                className="icon-btn size-[34px] min-h-[34px]"
              >
                <Expand size={17} />
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-[#10252c]/35" />
                <Dialog.Content
                  aria-describedby={undefined}
                  className="fixed inset-0 z-50 flex max-h-dvh flex-col overflow-auto bg-surface outline-none sm:inset-6 sm:rounded-2xl sm:shadow-xl"
                >
                  <div className="row sticky top-0 z-10 flex-wrap border-b bg-surface px-4 py-3 sm:px-7">
                    <Dialog.Title className="text-base font-semibold tracking-tight">
                      <span className="max-sm:hidden">Cash flow · </span>
                      {monthName(month)}
                    </Dialog.Title>
                    <div className="flex items-center gap-2">
                      {group}
                      <Dialog.Close className="icon-btn" aria-label="Close expanded view">
                        <X size={20} />
                      </Dialog.Close>
                    </div>
                  </div>
                  <div className="my-auto p-4 sm:p-8">
                    <Sankey key={grouping} review={review} grouping={grouping} expanded onSelect={select} />
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </div>
        )}
      </div>
      {!review && !isError ? (
        <div className="h-80 animate-pulse rounded-xl bg-bg" />
      ) : !review?.hasData ? (
        <div className="grid min-h-52 place-content-center justify-items-center gap-3">
          <ChartNoAxesCombined size={25} className="text-accent" />
          <span className="font-medium">
            {isError ? "Cash flow unavailable" : "No activity in " + monthName(month)}
          </span>
          {!isError && (
            <Link className="btn" to="/import">
              Import transactions
            </Link>
          )}
        </div>
      ) : (
        <>
          <Sankey
            key={month + grouping}
            review={review}
            grouping={grouping}
            expanded={false}
            onSelect={select}
          />
          {selected && <FlowDetails review={review} node={selected} close={() => select(undefined)} />}
        </>
      )}
    </section>
  );
}
