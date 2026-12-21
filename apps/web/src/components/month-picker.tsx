import { ChevronLeft, ChevronRight } from "lucide-react";
import { currentMonth, monthName, shiftMonth } from "@/lib/format";
export function MonthPicker({ month, select }: { month: string; select: (month: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <button
        aria-label="Previous month"
        className="rounded-md border p-1.5 hover:bg-white/5"
        disabled={month <= "1900-01"}
        onClick={() => select(shiftMonth(month, -1))}
      >
        <ChevronLeft size={14} />
      </button>
      <label className="relative min-w-[126px] rounded-md py-1 text-center text-[15px] font-semibold hover:bg-white/5 focus-within:ring">
        {monthName(month)}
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
        className="rounded-md border p-1.5 hover:bg-white/5"
        disabled={month >= currentMonth()}
        onClick={() => select(shiftMonth(month, 1))}
      >
        <ChevronRight size={14} />
      </button>
    </div>
  );
}
