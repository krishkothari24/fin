import { ChevronRight, Landmark } from "lucide-react";
import { Link } from "react-router";
import { money } from "@/lib/format";
import { useNetWorth } from "@/lib/queries";

export function AccountSummary() {
  const { data } = useNetWorth(true);
  return (
    <Link to="/net-worth" className="phone-account-summary">
      <span>
        Net worth
        <ChevronRight size={16} />
      </span>
      <strong>{data ? money(data.netWorth) : "—"}</strong>
      <span className="phone-account-pair">
        <span>
          Assets<b>{data ? money(data.assets) : "—"}</b>
        </span>
        <span>
          Liabilities<b>{data ? money(data.liabilities) : "—"}</b>
        </span>
      </span>
    </Link>
  );
}

export function ConnectBankRow() {
  return (
    <Link to="/settings?tab=connected" className="phone-sync-link">
      <Landmark size={19} aria-hidden />
      Bank sync and connections
      <ChevronRight size={17} aria-hidden />
    </Link>
  );
}
