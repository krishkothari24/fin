import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { CategoryIcon } from "@/components/category-icon";
import { MonthPicker } from "@/components/month-picker";
import { CashFlowWidget } from "@/components/dashboard/cash-flow-widget";
import { categoryLabel, categoryStyle } from "@/lib/categories";
import { flowLink } from "@/lib/cash-flow";
import { money, monthName } from "@/lib/format";
import { useReview } from "@/lib/queries";
import { MonthFlow } from "./month-flow";
import { TabHeading } from "./tab-heading";

function Breakdown({ month }: { month: string }) {
  const { data, isError, refetch } = useReview(month);
  if (isError)
    return (
      <button className="btn" onClick={() => void refetch()}>
        Retry spending
      </button>
    );
  if (!data)
    return (
      <div className="phone-loading" role="status">
        Loading spending…
      </div>
    );
  const rows = data.categories.filter((c) => Number(c.amount) !== 0).sort((a, b) => +b.amount - +a.amount);
  const delta =
    (Math.round(+data.current.outflow * 10000) - Math.round(+data.previous.outflow * 10000)) / 10000;
  const comparison = monthName(data.prevStart.slice(0, 7), true) + " 1–" + Number(data.prevEnd.slice(8));
  return (
    <section className="panel phone-breakdown">
      <div className="row">
        <h2>By category</h2>
        <Link className="text-link" to={"/spending?month=" + month}>
          Details <ChevronRight size={16} />
        </Link>
      </div>
      {data.hasPrevious && data.hasData && (
        <p className="phone-change">
          <strong className={delta > 0 ? "text-danger" : delta < 0 ? "text-success" : ""}>
            {delta === 0 ? "No change" : money(Math.abs(delta)) + (delta > 0 ? " more" : " less")}
          </strong>{" "}
          {delta === 0 ? "from" : "than"} {comparison}
        </p>
      )}
      {rows.length > 0 && rows.every((c) => +c.amount > 0) && (
        <div className="phone-stack" aria-hidden>
          {rows
            .filter((c) => +c.amount > 0)
            .map((c) => (
              <span
                key={c.category}
                style={{
                  flex: +c.amount,
                  background: categoryStyle(c.category).color,
                }}
              />
            ))}
        </div>
      )}
      {!rows.length && <p>No posted spending this month.</p>}
      {rows.map((c) => (
        <Link
          key={c.category}
          className="category-activity"
          to={flowLink(data, { kind: "expense", category: c.category })}
        >
          <CategoryIcon category={c.category} size={32} />
          <span>{categoryLabel(c.category)}</span>
          <strong className={+c.amount < 0 ? "text-success" : undefined}>{money(c.amount)}</strong>
          <ChevronRight size={16} aria-hidden />
        </Link>
      ))}
      {rows.length > 0 && (
        <Link className="text-link" to={flowLink(data, { kind: "expense" })}>
          All spending <ChevronRight size={16} />
        </Link>
      )}
    </section>
  );
}

export function PhoneCashFlow({
  month,
  select,
  trends,
  tools,
}: {
  month: string;
  select: (value: string) => void;
  trends: ReactNode;
  tools: ReactNode;
}) {
  const [view, setView] = useState("Spending");
  return (
    <div className="phone-cash">
      <TabHeading title="Cash flow" />
      <MonthPicker month={month} select={select} />
      <MonthFlow month={month} detail />
      <div className="phone-segment" role="group" aria-label="Cash flow view">
        {["Spending", "Flow map", "Trends"].map((label) => (
          <button type="button" key={label} aria-pressed={view === label} onClick={() => setView(label)}>
            {label}
          </button>
        ))}
      </div>
      {view === "Spending" ? (
        <Breakdown month={month} />
      ) : view === "Flow map" ? (
        <CashFlowWidget key={month} month={month} report />
      ) : (
        trends
      )}
      {tools}
    </div>
  );
}
