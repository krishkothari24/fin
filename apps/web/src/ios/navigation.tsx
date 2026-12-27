import { useContext, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowLeftRight,
  Bell,
  BookOpenCheck,
  CalendarDays,
  ChartNoAxesCombined,
  ChartPie,
  ChevronLeft,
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
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useAlerts, useItems } from "@/lib/queries";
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
    "Money",
    [
      ["Investments", "/investments", ChartNoAxesCombined],
      ["Bills & subscriptions", "/recurring", CalendarDays],
      ["Accounts", "/accounts", Landmark],
      ["Transactions", "/transactions", ArrowLeftRight],
      ["Cash flow", "/cash-flow", ChartPie],
      ["Import data", "/import", FileUp],
    ],
  ],
  [
    "Planning",
    [
      ["Budgets", "/budgets", Wallet],
      ["Goals", "/goals", Goal],
      ["Cash forecast", "/cash-forecast", TrendingUp],
      ["Liabilities", "/liabilities", ReceiptText],
      ["Manual assets", "/manual-assets", Trees],
    ],
  ],
  [
    "Reports",
    [
      ["Net worth", "/net-worth", CircleDollarSign],
      ["Spending", "/spending", ChartPie],
      ["Monthly report", "/report", FileText],
      ["Monthly close", "/monthly-close", BookOpenCheck],
    ],
  ],
] as const;

function TopBar() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { personal, bank } = useContext(DeviceContext)!;
  const { signOut } = useAuth();
  const alerts = useAlerts();
  const items = useItems();
  const home = pathname === "/";
  const canGoBack = !tabs.some(([, path]) => path === pathname) || (pathname === "/transactions" && !!search);
  const sandbox =
    personal &&
    ((bank.account?.realm === "sandbox" && bank.account.connections.length) ||
      items.data?.some((i) => i.institutionName?.startsWith("Plaid Sandbox · ")));
  return (
    <header className="phone-header">
      {canGoBack ? (
        <button className="phone-back" onClick={() => void navigate(-1)}>
          <ChevronLeft size={23} aria-hidden />
          Back
        </button>
      ) : (
        <Link to="/" className="phone-logo" aria-label="Fin home">
          <FinBrand />
        </Link>
      )}
      {!canGoBack && !personal && <span className="phone-mode">Sample</span>}
      {!canGoBack && !!sandbox && (
        <Link className="phone-mode" to="/settings?tab=connected">
          Sandbox
        </Link>
      )}
      {!canGoBack && personal && bank.account?.realm === "production" && (
        <Link className="phone-mode" to="/settings?tab=connected">
          {bank.busy
            ? "Syncing…"
            : bank.error || bank.needsRestore || bank.outcomes?.some((r) => r.state !== "ready")
              ? "Check sync"
              : "Live"}
        </Link>
      )}
      <div className="phone-tools">
        {home ? (
          <Link to="/settings?tab=dashboard" aria-label="Customize home">
            <SlidersHorizontal />
          </Link>
        ) : (
          <Link to="/ask" aria-label="Ask Fin">
            <Sparkles />
          </Link>
        )}
        <Link to="/settings?tab=alerts" aria-label="Current alerts">
          <Bell />
          {!!alerts.data?.alerts.length && <span className="phone-alert-dot" />}
        </Link>
        <button onClick={() => void signOut()} aria-label={personal ? "Lock Fin" : "Leave sample"}>
          {personal ? <LockKeyhole /> : <LogOut />}
        </button>
      </div>
    </header>
  );
}

function MoreSheet({ dismiss }: { dismiss: () => void }) {
  const { personal } = useContext(DeviceContext)!;
  const { session, signOut } = useAuth();
  const sheet = useRef<HTMLDivElement>(null);
  const dragStart = useRef<number | null>(null);
  function resetDrag() {
    dragStart.current = null;
    sheet.current?.style.removeProperty("translate");
    sheet.current?.removeAttribute("data-dragging");
  }
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="phone-scrim" />
      <Dialog.Content ref={sheet} className="phone-sheet" aria-describedby={undefined}>
        <div
          className="phone-sheet-heading"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragStart.current = event.clientY;
            sheet.current?.setAttribute("data-dragging", "");
          }}
          onPointerMove={(event) => {
            if (!event.isPrimary || dragStart.current === null || !sheet.current) return;
            sheet.current.style.translate = "0 " + Math.max(0, event.clientY - dragStart.current) + "px";
          }}
          onPointerUp={(event) => {
            if (!event.isPrimary || dragStart.current === null) return;
            const distance = event.clientY - dragStart.current;
            resetDrag();
            if (distance > 70) dismiss();
          }}
          onLostPointerCapture={resetDrag}
        >
          <Dialog.Title>More</Dialog.Title>
          <Dialog.Close aria-label="Close navigation">
            <X size={20} />
          </Dialog.Close>
        </div>
        <div className="phone-sheet-body">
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
                    <ChevronRight size={16} aria-hidden />
                  </NavLink>
                ))}
              </div>
            </section>
          ))}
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
      </Dialog.Content>
    </Dialog.Portal>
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
  const { pathname, search } = useLocation();
  return (
    <div className="workspace phone-frame">
      <TopBar />
      <main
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
