import { Link } from "react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { NetWorthDto } from "@fin/shared";
import { formatDate, money, monthName } from "@/lib/format";

export default function BalanceMonths({
  closes,
  showAll,
}: {
  closes: NonNullable<NetWorthDto["series"]>;
  showAll: boolean;
}) {
  return (
    <div className="balance-months">
      {closes.slice(0, showAll ? undefined : 12).map((point, index) => {
        const previous = closes[index + 1];
        const delta = previous ? +point.netWorth - +previous.netWorth : null;
        const month = point.date.slice(0, 7);
        return (
          <details key={point.date}>
            <summary>
              <span>{monthName(month)}</span>
              <span>
                <strong>{money(point.netWorth)}</strong>
                {delta !== null && (
                  <small className={delta > 0 ? "text-success" : delta < 0 ? "text-danger" : ""}>
                    <span className="sr-only">Change from {formatDate(previous.date)} </span>
                    {delta > 0 ? "+" : ""}
                    {money(delta)}
                  </small>
                )}
              </span>
              <ChevronDown size={17} aria-hidden />
            </summary>
            <div>
              <p>
                {point.accounts} {point.accounts === 1 ? "account" : "accounts"} · {formatDate(point.date)}
              </p>
              <div className="row">
                <span>Assets</span>
                <strong>{money(point.assets)}</strong>
              </div>
              <div className="row">
                <span>Liabilities</span>
                <strong>{money(point.liabilities)}</strong>
              </div>
              <Link to={"/cash-flow?month=" + month} className="text-link">
                Cash flow <ChevronRight size={16} />
              </Link>
            </div>
          </details>
        );
      })}
    </div>
  );
}
