import { Link } from "react-router";
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight } from "lucide-react";
import { currentMonth, money, monthName } from "@/lib/format";
import { flowLink } from "@/lib/cash-flow";
import { useMonth } from "@/hooks/use-month";
import { useReview } from "@/lib/queries";

export function MonthSelect() {
  const { month, select } = useMonth();
  return (
    <label className="phone-month">
      {monthName(month)}
      <ChevronDown size={15} />
      <input
        type="month"
        min="1900-01"
        max={currentMonth()}
        aria-label="Select month"
        value={month}
        onChange={(e) => select(e.target.value)}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            /* iOS opens the picker directly. */
          }
        }}
      />
    </label>
  );
}

export function MonthFlow({ month, detail = false }: { month: string; detail?: boolean }) {
  const { data, isError, refetch } = useReview(month);
  const values = data?.hasData ? data.current : null;
  const scale = values ? Math.max(Math.abs(+values.income), Math.abs(+values.outflow), 0.01) : 1;
  const summary = [
    ["Income", ArrowDownLeft, values?.income, data ? flowLink(data, { kind: "income" }) : "/cash-flow"],
    ["Spending", ArrowUpRight, values?.outflow, "/spending?month=" + month],
  ] as const;
  return (
    <section className="panel phone-flow" aria-label="Monthly summary">
      {!detail && (
        <div className="flow-header">
          <h2>
            <Link to={"/cash-flow?month=" + month}>
              Cash flow <ChevronRight size={16} />
            </Link>
          </h2>
          <MonthSelect />
        </div>
      )}
      {isError ? (
        <button className="text-link" onClick={() => void refetch()}>
          Couldn’t load cash flow · Retry
        </button>
      ) : values ? (
        <>
          <div className="flow-pair">
            {summary.map(([title, Icon, amount, to]) => (
              <Link key={title} to={to} className="flow-amount">
                <span className="flow-glyph">
                  <Icon size={18} />
                </span>
                <span className="flow-label">{title}</span>
                <ChevronRight aria-hidden size={15} />
                <strong>{money(amount!)}</strong>
                <span className="flow-track" aria-hidden>
                  <i
                    style={{
                      width: (Math.abs(Number(amount)) / scale) * 100 + "%",
                    }}
                  />
                </span>
              </Link>
            ))}
          </div>
          <Link to={"/report?month=" + month} className="flow-bottom">
            <span>
              <span>Net cash flow</span>{" "}
              <b className={Number(values.net) < 0 ? "text-danger" : "text-success"}>
                {Number(values.net) > 0 ? "+" : ""}
                {money(values.net)}
              </b>
            </span>
            {data?.savingsRate != null && (
              <span>
                Savings rate <b>{data.savingsRate}%</b>
              </span>
            )}
          </Link>
        </>
      ) : (
        <div className="flow-quiet">
          <span>Net cash flow</span>
          <p>{data ? "No posted activity this month." : "Loading…"}</p>
        </div>
      )}
      {!!data?.excludedCurrency && (
        <Link
          className="text-link text-alert"
          to={"/transactions?report=currency&start=" + data.start + "&end=" + data.end}
        >
          {data.excludedCurrency} excluded for other or unknown currencies
        </Link>
      )}
    </section>
  );
}
