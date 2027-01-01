import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowLeftRight,
  Bell,
  BookOpenCheck,
  CalendarDays,
  ChartNoAxesCombined,
  ChartPie,
  ChevronRight,
  CircleDollarSign,
  FileText,
  FileUp,
  Goal,
  House,
  Landmark,
  LayoutGrid,
  LockKeyhole,
  LogOut,
  ReceiptText,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trees,
  TrendingUp,
  UserRound,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useAlerts, useItems, useManualAssets } from "@/lib/queries";
import { BackButton, LockButton, WorkspaceBadge } from "./tab-heading";
import { PhoneSheet } from "./sheet";
import { FinBrand } from "./brand";
import { DeviceContext } from "./context";

const tabs = [
  ["Home", "/", House],
  ["Accounts", "/accounts", Landmark],
  ["Activity", "/transactions", ArrowLeftRight],
  ["Cash flow", "/cash-flow", ChartPie],
] as const;

const groups = [
  [
    "Plan",
    [
      ["Budgets", "/budgets", Wallet],
      ["Goals", "/goals", Goal],
      ["Recurring", "/recurring", CalendarDays],
      ["Cash forecast", "/cash-forecast", TrendingUp],
    ],
  ],
  [
    "Explore",
    [
      ["Investments", "/investments", ChartNoAxesCombined],
      ["Net worth", "/net-worth", CircleDollarSign],
      ["Spending", "/spending", ChartPie],
      ["Monthly report", "/report", FileText],
    ],
  ],
  [
    "Manage",
    [
      ["Manual assets", "/manual-assets", Trees],
      ["Liabilities", "/liabilities", ReceiptText],
      ["Import data", "/import", FileUp],
      ["Monthly close", "/monthly-close", BookOpenCheck],
    ],
  ],
] as const;

function TopBar() {
  const { pathname, search } = useLocation();
  const alerts = useAlerts();
  const items = useItems();
  const manual = useManualAssets();
  const hasData =
    items.data?.some((i) => i.accounts) || manual.data?.assets.length || manual.data?.liabilities.length;
  const home = pathname === "/";
  const hasOwnHeader = pathname === "/recurring" || pathname === "/transactions";
  const detail =
    !tabs.some(([, path]) => path === pathname) ||
    (pathname === "/accounts" && !!search);
  if (hasOwnHeader || (!home && !detail)) return null;
  return (
    <header className="phone-header">
      {home ? (
        <>
          <Link to="/" className="phone-logo" aria-label="Fin home">
            <FinBrand />
          </Link>
          <WorkspaceBadge />
        </>
      ) : (
        <BackButton />
      )}
      <div className="phone-tools">
        {home && !!hasData && (
          <Link to="/settings?tab=dashboard" aria-label="Customize home">
            <SlidersHorizontal aria-hidden />
          </Link>
        )}
        {pathname !== "/settings" && !!hasData && (
          <Link to="/settings?tab=alerts" aria-label="Current alerts">
            <Bell aria-hidden />
            {!!alerts.data?.alerts.length && <span className="phone-alert-dot" />}
          </Link>
        )}
        <LockButton />
      </div>
    </header>
  );
}

function MoreSheet({ dismiss }: { dismiss: () => void }) {
  const { personal, spending } = useContext(DeviceContext)!;
  const { session, signOut } = useAuth();
  return (
    <PhoneSheet title="More" closeLabel="Close navigation" dismiss={dismiss}>
      <div className="phone-menu">
        <Link to="/settings?tab=profile" className="phone-profile" onClick={dismiss}>
          <span className="phone-profile-icon">
            <UserRound size={21} />
          </span>
          <span>
            <strong>{personal ? "Your profile" : "Sample data"}</strong>
            <small>{personal ? session?.user.email : "Edits are temporary"}</small>
          </span>
          <ChevronRight size={19} />
        </Link>
        <div className="phone-shortcuts">
          <Link to="/ask" onClick={dismiss}>
            <Sparkles />
            Ask Fin
          </Link>
          <Link to="/settings" onClick={dismiss}>
            <Settings2 />
            Settings
          </Link>
        </div>
        {groups.map(([title, links]) => (
          <section key={title}>
            <h3>{title}</h3>
            <div className="phone-menu-list">
              {links.map(([name, to, Icon]) => (
                <NavLink key={to} to={to} onClick={dismiss}>
                  <Icon size={20} aria-hidden />
                  {name}
                  <ChevronRight className="phone-menu-chevron" aria-hidden />
                </NavLink>
              ))}
            </div>
          </section>
        ))}
        {spending.isSuccess && (
          <section>
            <h3>Admin</h3>
            <div className="phone-menu-list">
              <NavLink to="/admin/spending" onClick={dismiss}>
                <ReceiptText size={20} aria-hidden />
                Provider costs
                <ChevronRight className="phone-menu-chevron" aria-hidden />
              </NavLink>
            </div>
          </section>
        )}
        <button
          className="phone-exit"
          onClick={() => {
            dismiss();
            void signOut();
          }}
        >
          {personal ? <LockKeyhole size={19} /> : <LogOut size={19} />}
          {personal ? "Lock Fin" : "Leave sample"}
        </button>
      </div>
    </PhoneSheet>
  );
}

function TabBar() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  return (
    <nav aria-label="Quick navigation" className="phone-tabs print:hidden">
      {tabs.map(([name, to, Icon]) => (
        <NavLink
          to={to}
          key={to}
          end
          onClick={() => {
            if (pathname === to) document.querySelector(".phone-scroll")?.scrollTo({ top: 0 });
          }}
        >
          <Icon size={22} aria-hidden />
          {name}
        </NavLink>
      ))}
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger data-current={!tabs.some(([, to]) => to === pathname)} aria-label="Open navigation">
          <LayoutGrid size={22} aria-hidden />
          More
        </Dialog.Trigger>
        <MoreSheet dismiss={() => setOpen(false)} />
      </Dialog.Root>
    </nav>
  );
}

export function PhoneFrame({ children, notices }: { children: ReactNode; notices: ReactNode }) {
  const { key, pathname, search } = useLocation();
  const main = useRef<HTMLElement>(null);
  const positions = useRef(new Map<string, number>());
  // A detail page can load before the previous list is tall enough to restore.
  useLayoutEffect(() => {
    const node = main.current!;
    const saved = positions.current.get(key);
    let observer: ResizeObserver | undefined;
    if (saved) {
      const restore = () => {
        if (node.scrollHeight - node.clientHeight >= saved) {
          node.scrollTop = saved;
          observer?.disconnect();
        }
      };
      observer = new ResizeObserver(restore);
      observer.observe(node.querySelector(".phone-content")!);
      restore();
    }
    const stop = () => observer?.disconnect();
    node.addEventListener("pointerdown", stop, { once: true });
    const history = positions.current;
    return () => {
      stop();
      node.removeEventListener("pointerdown", stop);
      if (history.size >= 40) history.delete(history.keys().next().value!);
      history.set(key, node.scrollTop);
    };
  }, [key]);
  return (
    <div className="workspace phone-frame">
      <TopBar />
      <main
        ref={main}
        className="phone-scroll"
        key={pathname === "/transactions" || pathname === "/settings" ? pathname + search : pathname}
      >
        {notices}
        <div className="phone-content" data-route={pathname}>
          {children}
        </div>
      </main>
      <TabBar />
    </div>
  );
}
