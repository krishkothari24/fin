import { useId, useState } from "react";
import { NavLink, Link, useLocation } from "react-router";
import {
  ArrowLeftRight,
  ChartNoAxesCombined,
  ChevronDown,
  FileUp,
  Landmark,
  LayoutDashboard,
  LockKeyhole,
  LogIn,
  LogOut,
  NotebookText,
  Settings,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { isLocal } from "@/lib/local";

const destinations = [
  ["Overview", "/", LayoutDashboard],
  ["Accounts", "/accounts", Landmark],
  ["Transactions", "/transactions", ArrowLeftRight],
  ["Investments", "/investments", ChartNoAxesCombined],
  ["Ask Fin", "/ask", Sparkles],
] as const;

const sections = [
  {
    title: "Reports",
    Icon: NotebookText,
    links: [
      ["Monthly report", "/report"],
      ["Monthly close", "/monthly-close"],
      ["Net worth", "/net-worth"],
      ["Spending", "/spending"],
      ["Cash flow", "/cash-flow"],
      ["Bills & subscriptions", "/recurring"],
    ],
  },
  {
    title: "Planning",
    Icon: Wallet,
    links: [
      ["Cash forecast", "/cash-forecast"],
      ["Budgets", "/budgets"],
      ["Goals", "/goals"],
      ["Liabilities", "/liabilities"],
      ["Manual assets", "/manual-assets"],
    ],
  },
] as const;

export function Brand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link
      to="/"
      onClick={onNavigate}
      className="inline-flex items-center gap-2.5 text-[23px] font-semibold tracking-[-.055em]"
    >
      <img src="/favicon.svg" alt="" width={29} height={29} />
      Fin
    </Link>
  );
}

function NavSection({
  section: { title, Icon, links },
  onNavigate,
}: {
  section: (typeof sections)[number];
  onNavigate?: () => void;
}) {
  const { pathname } = useLocation();
  const id = useId();
  const [toggle, setToggle] = useState<{ pathname: string; open: boolean }>();
  const active = links.some(([, to]) => pathname === to);
  const open = toggle?.pathname === pathname ? toggle.open : active;
  return (
    <div>
      <button
        type="button"
        className="nav-item w-full text-left"
        data-current={active && !open}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setToggle({ pathname, open: !open })}
      >
        <Icon size={17} strokeWidth={1.75} />
        <span className="flex-1">{title}</span>
        <ChevronDown size={14} className={open ? "rotate-180" : undefined} />
      </button>
      <div id={id} hidden={!open} className="ml-[19px] border-l pl-2">
        {links.map(([label, to]) => (
          <NavLink key={to} to={to} onClick={onNavigate} className="nav-item nav-child">
            {label}
          </NavLink>
        ))}
      </div>
    </div>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { session, signOut } = useAuth();
  const sample = isLocal && session?.user.email === "Sample data";
  const SessionIcon = sample ? LogIn : isLocal ? LockKeyhole : LogOut;

  return (
    <aside className="sidebar">
      <div className="px-2.5 pt-1 pb-5">
        <Brand onNavigate={onNavigate} />
      </div>
      <nav aria-label="Main navigation" className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {destinations.map(([title, to, Icon]) => (
          <NavLink key={to} to={to} end={to === "/"} onClick={onNavigate} className="nav-item">
            <Icon size={17} strokeWidth={1.75} />
            {title}
          </NavLink>
        ))}
        <div className="mt-3 border-t pt-2">
          {sections.map((section) => (
            <NavSection key={section.title} section={section} onNavigate={onNavigate} />
          ))}
        </div>
      </nav>
      <div className="mt-2 border-t pt-2">
        <NavLink className="nav-item" to="/import" onClick={onNavigate}>
          <FileUp size={17} strokeWidth={1.75} />
          Import data
        </NavLink>
        <NavLink className="nav-item" to="/settings" onClick={onNavigate}>
          <Settings size={17} strokeWidth={1.75} />
          Settings
        </NavLink>
        <button
          type="button"
          className="nav-item mt-2 w-full text-left"
          onClick={async () => {
            await signOut();
            onNavigate?.();
          }}
        >
          <SessionIcon size={17} strokeWidth={1.75} />
          {sample ? "Use my own data" : isLocal ? "Lock workspace" : "Sign out"}
        </button>
      </div>
    </aside>
  );
}
