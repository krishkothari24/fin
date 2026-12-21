import { NavLink, Link } from "react-router";
import {
  LayoutDashboard,
  NotebookText,
  Landmark,
  ArrowLeftRight,
  ChartPie,
  ChartNoAxesCombined,
  Wallet,
  CreditCard,
  RefreshCw,
  Target,
  Settings,
  Layers,
  ArrowUpDown,
  LogOut,
  ChartSpline,
  ArrowRight,
  ShieldCheck,
  LockKeyhole,
  Sparkles,
  FileUp,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { isLocal } from "@/lib/local";

const groups: [string, [string, string, LucideIcon][]][] = [
  [
    "",
    [
      ["Overview", "/", LayoutDashboard],
      ["Accounts", "/accounts", Landmark],
      ["Transactions", "/transactions", ArrowLeftRight],
      ["Investments", "/investments", ChartNoAxesCombined],
      ["Ask Fin", "/ask", Sparkles],
    ],
  ],
  [
    "Insights",
    [
      ["Monthly report", "/report", NotebookText],
      ["Net worth", "/net-worth", ChartSpline],
      ["Spending", "/spending", ChartPie],
      ["Cash flow", "/cash-flow", ArrowUpDown],
      ["Recurring", "/recurring", RefreshCw],
    ],
  ],
  [
    "Planning",
    [
      ["Budgets", "/budgets", Wallet],
      ["Goals", "/goals", Target],
      ["Liabilities", "/liabilities", CreditCard],
      ["Manual assets", "/manual-assets", Layers],
    ],
  ],
];
export function Brand() {
  return (
    <Link to="/" className="inline-flex items-center gap-2.5 text-[24px] font-bold tracking-[-.06em]">
      <img src="/favicon.svg" alt="" width={30} height={30} />
      Fin
    </Link>
  );
}
export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { session, signOut } = useAuth();
  const sample = isLocal && session?.user.email === "Sample data";
  return (
    <aside
      className="sidebar"
      onClick={(e) => {
        if ((e.target as Element).closest("a")) onNavigate?.();
      }}
    >
      <div className="flex items-center justify-between px-3 pt-1 pb-5">
        <Brand />
        {isLocal && (
          <span className="flex items-center gap-1 text-[11px] text-text-muted">
            <ShieldCheck size={13} />
            {session?.user.localPlaid === "sandbox"
              ? "Sandbox"
              : session?.user.localPlaid
                ? "Local + Plaid"
                : "Local"}
          </span>
        )}
      </div>
      <nav className="flex-1 overflow-y-auto">
        {groups.map(([section, links]) => (
          <section key={section}>
            {section && <h2 className="nav-group">{section}</h2>}
            {links.map(([title, to, Icon]) => (
              <NavLink key={to} className="nav-item" end={to === "/"} to={to}>
                <Icon size={17} strokeWidth={1.75} />
                {title}
              </NavLink>
            ))}
          </section>
        ))}
      </nav>
      <div className="mt-2 border-t pt-2">
        <NavLink className="nav-item" to="/import">
          <FileUp size={17} />
          Import data
        </NavLink>
        <NavLink className="nav-item" to="/settings">
          <Settings size={17} />
          Settings
        </NavLink>
        <button
          className="mt-2 flex w-full items-center gap-2.5 rounded-xl p-2.5 text-left hover:bg-white/5"
          onClick={async () => {
            await signOut();
            onNavigate?.();
          }}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/15 text-[12px] font-semibold text-accent">
            {sample ? (
              "S"
            ) : isLocal ? (
              <LockKeyhole size={15} />
            ) : (
              session?.user.email?.slice(0, 2).toUpperCase()
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{session?.user.email}</div>
            <div className="mt-0.5 text-[11px] text-text-muted">
              {sample ? "Use my own data" : isLocal ? "Lock workspace" : "Sign out"}
            </div>
          </div>
          {sample ? <ArrowRight size={15} /> : <LogOut size={15} />}
        </button>
      </div>
    </aside>
  );
}
