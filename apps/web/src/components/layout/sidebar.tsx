import { useId, useState } from "react";
import { NavLink, Link, useLocation } from "react-router";
import {
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  CalendarDays,
  ChartNoAxesCombined,
  ChartPie,
  ChevronDown,
  FileUp,
  House,
  Landmark,
  LockKeyhole,
  LogOut,
  Settings,
  Sparkles,
  Wallet,
  Waypoints,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { isLocal } from "@/lib/local";
import { useAlerts } from "@/lib/queries";
import { initials } from "@/lib/format";

const destinations = [
  ["Overview", "/", House],
  ["Accounts", "/accounts", Landmark],
  ["Transactions", "/transactions", ArrowLeftRight],
  ["Cash flow", "/cash-flow", Waypoints],
  ["Investments", "/investments", ChartNoAxesCombined],
  ["Bills & subscriptions", "/recurring", CalendarDays],
] as const;

const sections = [
  {
    title: "Reports",
    Icon: ChartPie,
    links: [
      ["Monthly report", "/report"],
      ["Monthly close", "/monthly-close"],
      ["Net worth", "/net-worth"],
      ["Spending", "/spending"],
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
      className="inline-flex items-center gap-2.5 text-[25px] font-bold tracking-[-.055em]"
    >
      <img src="/favicon.svg" alt="" width={32} height={32} />
      Fin
    </Link>
  );
}

export function AlertsLink({ onNavigate }: { onNavigate?: () => void }) {
  const { data } = useAlerts();
  const count = data?.alerts.length ?? 0;
  return (
    <Link
      onClick={onNavigate}
      to="/settings?tab=alerts"
      className="icon-btn relative"
      aria-label="Current alerts"
      title={count ? count + " alerts" : "Alerts"}
    >
      <Bell size={18} strokeWidth={1.8} />
      {!!count && (
        <span className="absolute top-2 right-2 size-2.5 rounded-full border-2 border-surface bg-[#f26c48]" />
      )}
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
        <Icon size={18} strokeWidth={1.75} />
        <span className="flex-1">{title}</span>
        <ChevronDown size={15} className={open ? "rotate-180" : undefined} />
      </button>
      <div id={id} hidden={!open} className="ml-[21px] border-l pl-2">
        {links.map(([label, to]) => (
          <NavLink key={to} to={to} onClick={onNavigate} className="nav-item nav-child">
            {label}
          </NavLink>
        ))}
      </div>
    </div>
  );
}

export function ProfileControl({
  onNavigate,
  mobile = false,
}: {
  onNavigate?: () => void;
  mobile?: boolean;
}) {
  const { session, signOut } = useAuth();
  const name = session?.user.email ?? "Profile";
  const sample = isLocal && name === "Sample data";
  const Icon = isLocal ? LockKeyhole : LogOut;
  const action = isLocal ? "Lock workspace" : "Sign out";
  const avatar = (
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/10 text-xs font-semibold text-accent">
      {initials(name)}
    </span>
  );
  const exit = () => {
    void signOut();
    onNavigate?.();
  };
  if (sample) {
    return (
      <Link
        to="/sign-in"
        onClick={exit}
        aria-label="Use my data"
        title="Use my data"
        className={mobile ? "text-link" : "nav-item min-h-14 px-2"}
      >
        {!mobile && avatar}
        {mobile ? name : <span className="flex-1">{name}</span>}
        <ArrowUpRight size={15} />
      </Link>
    );
  }
  return (
    <div className="row gap-1">
      {!mobile && (
        <Link to="/settings?tab=profile" onClick={onNavigate} className="nav-item min-h-14 flex-1 px-2">
          {avatar}
          <span className="truncate">{name}</span>
        </Link>
      )}
      <button type="button" aria-label={action} title={action} className="icon-btn" onClick={exit}>
        <Icon size={18} />
      </button>
    </div>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <aside className="sidebar">
      <div className="row pb-6 pl-3">
        <Brand onNavigate={onNavigate} />
        <AlertsLink onNavigate={onNavigate} />
      </div>
      <nav aria-label="Main navigation" className="min-h-0 flex-1 overflow-y-auto">
        {destinations.map(([title, to, Icon]) => (
          <NavLink key={to} to={to} end={to === "/"} onClick={onNavigate} className="nav-item">
            <Icon size={18} strokeWidth={1.75} />
            {title}
          </NavLink>
        ))}
        <div className="mt-4 border-t pt-3">
          {sections.map((section) => (
            <NavSection key={section.title} section={section} onNavigate={onNavigate} />
          ))}
          <NavLink to="/ask" onClick={onNavigate} className="nav-item">
            <Sparkles size={18} strokeWidth={1.75} />
            Ask Fin
          </NavLink>
        </div>
      </nav>
      <div className="mt-3">
        <NavLink className="nav-item" to="/import" onClick={onNavigate}>
          <FileUp size={18} strokeWidth={1.75} />
          Import data
        </NavLink>
        <NavLink className="nav-item" to="/settings" onClick={onNavigate}>
          <Settings size={18} strokeWidth={1.75} />
          Settings
        </NavLink>
        <div className="mt-3 border-t pt-2">
          <ProfileControl onNavigate={onNavigate} />
        </div>
      </div>
    </aside>
  );
}
