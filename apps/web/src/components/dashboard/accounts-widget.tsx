import { Link } from "react-router";
import { ArrowUpRight, Landmark, CreditCard, ChartNoAxesCombined, Wallet } from "lucide-react";
import { useAccounts, useDashboardConfig } from "@/lib/queries";
import { formatMoney } from "@/lib/format";

export function AccountsWidget() {
  const { data } = useAccounts();
  const { data: config } = useDashboardConfig();
  const rows = (data ?? []).filter((a) => !config?.hiddenAccountIds.includes(a.id) && !a.isHidden);
  return (
    <section className="panel h-full p-5">
      <div className="panel-title">
        <h2>Accounts</h2>
        <Link className="text-link" to="/accounts">
          View all <ArrowUpRight size={14} />
        </Link>
      </div>
      <div className="divide-y">
        {rows.slice(0, 6).map((a) => {
          const debt = a.type === "credit" || a.type === "loan";
          const Icon = debt
            ? CreditCard
            : a.type === "investment"
              ? ChartNoAxesCombined
              : a.subtype === "savings"
                ? Wallet
                : Landmark;
          return (
            <Link
              key={a.id}
              to={a.type === "investment" ? "/investments?account=" + a.id : "/transactions?account=" + a.id}
              className="row group py-[10px]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={
                    "grid size-[32px] shrink-0 place-items-center rounded-[10px] " +
                    (debt
                      ? "bg-[#faa96918] text-[#f2b476]"
                      : a.type === "investment"
                        ? "bg-violet-400/10 text-violet-300"
                        : "bg-accent/10 text-accent")
                  }
                >
                  <Icon size={16} />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-medium group-hover:text-accent">{a.name}</div>
                  <div className="truncate text-[11px] text-text-muted">
                    {a.institutionName}
                    {a.mask && " •• " + a.mask}
                  </div>
                </div>
              </div>
              <span className="shrink-0 font-medium">
                {a.currentBalance == null
                  ? "—"
                  : formatMoney((debt ? -1 : 1) * Number(a.currentBalance), a.currency)}
              </span>
            </Link>
          );
        })}
      </div>
      {!rows.length && (
        <Link className="text-link" to="/import">
          Add an account
        </Link>
      )}
      {rows.length > 6 && (
        <Link className="text-link" to="/accounts">
          +{rows.length - 6} more
        </Link>
      )}
    </section>
  );
}
