import { Link } from "react-router";
import { ArrowUpRight } from "lucide-react";
import { AccountIcon } from "@/components/account-icon";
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
          return (
            <Link
              key={a.id}
              to={a.type === "investment" ? "/investments?account=" + a.id : "/transactions?account=" + a.id}
              className="row group py-2.5"
              title={[a.institutionName, a.mask].filter(Boolean).join(" · ")}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <AccountIcon account={a} />
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-medium group-hover:text-accent">{a.name}</div>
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
