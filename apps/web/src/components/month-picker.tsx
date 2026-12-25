import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { currentMonth, monthName, shiftMonth } from "@/lib/format";

export function MonthPicker({ month, select }: { month: string; select: (month: string) => void }) {
  return (
    <div className="inline-flex max-w-full items-center rounded-[10px] border border-control bg-surface p-0.5">
      <button
        aria-label="Previous month"
        className="grid size-8 place-items-center rounded-lg hover:bg-surface-hover"
        disabled={month <= "1900-01"}
        onClick={() => select(shiftMonth(month, -1))}
      >
        <ChevronLeft size={16} />
      </button>
      <label className="relative flex min-h-8 min-w-[132px] max-[375px]:min-w-[82px] items-center justify-center gap-2 rounded-lg px-1.5 text-[13px] font-medium hover:bg-surface-hover focus-within:ring-2 focus-within:ring-accent">
        <CalendarDays size={15} className="max-[375px]:hidden" />
        <span className="max-[375px]:hidden">{monthName(month)}</span>
        <span className="min-[375px]:hidden">
          {monthName(month, true)} {month.slice(0, 4)}
        </span>
        <input
          aria-label="Select month"
          type="month"
          min="1900-01"
          max={currentMonth()}
          value={month}
          onChange={(e) => select(e.target.value)}
          onClick={(e) => {
            try {
              e.currentTarget.showPicker?.();
            } catch {
              /* Native control remains keyboard-operable. */
            }
          }}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
      <button
        aria-label="Next month"
        className="grid size-8 place-items-center rounded-lg enabled:hover:bg-surface-hover"
        disabled={month >= currentMonth()}
        onClick={() => select(shiftMonth(month, 1))}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
