import { useContext } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Navigate } from "react-router";
import { useItems } from "@/lib/queries";
import { DeviceContext } from "./context";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const bills = [
  ["Plaid billing", "https://dashboard.plaid.com/settings/team/billing"],
  ["Supabase billing", "https://supabase.com/dashboard/org/tukqipainxqqjpdqvywb/billing"],
];

export default function AdminSpending() {
  const { personal, spending } = useContext(DeviceContext)!;
  const items = useItems();
  if (!personal || spending.isError) return <Navigate replace to="/" />;
  if (!spending.data) return <p role="status">Loading spending…</p>;

  const { connections, monthlyCents } = spending.data;
  const names = new Map(items.data?.map((item) => [item.id, item.institutionName]));
  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Admin spending</h1>
        <button className="btn" onClick={() => void spending.refetch()} disabled={spending.isFetching}>
          <RefreshCw size={16} aria-hidden /> Refresh
        </button>
      </div>
      <section className="panel grid gap-2 p-4" aria-labelledby="plaid-estimate">
        <h2 id="plaid-estimate">Estimated monthly Plaid cost</h2>
        <p className="text-3xl font-semibold tabular-nums">{usd.format(monthlyCents / 100)}</p>
        <p className="text-sm text-text-muted">Pay-as-you-go estimate based on the live connections registered in Fin.</p>
      </section>
      <section className="panel grid gap-3 p-4" aria-labelledby="plaid-connections">
        <h2 id="plaid-connections">Plaid connections ({connections.length})</h2>
        {connections.length === 0 ? <p>No live connections.</p> : (
          <ul className="divide-y">
            {connections.map(({ id, kind, monthlyCents }, index) => {
              const label = kind === "brokerage" ? "Brokerage" : "Bank or card";
              const name = id && names.get(id);
              return (
                <li key={id ?? index} className="flex justify-between gap-3 py-3">
                  <div>
                    <strong>{name || label}</strong>
                    {name && <p className="text-sm text-text-muted">{label}</p>}
                  </div>
                  <span className="shrink-0 tabular-nums">{usd.format(monthlyCents / 100)}/mo</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="panel grid gap-3 p-4" aria-labelledby="provider-bills">
        <h2 id="provider-bills">Provider bills</h2>
        {bills.map(([label, href]) => (
          <a key={href} className="text-link flex items-center justify-between gap-3 py-2" href={href} target="_blank" rel="noopener noreferrer">
            {label} <ArrowUpRight size={16} aria-hidden />
          </a>
        ))}
      </section>
    </div>
  );
}
