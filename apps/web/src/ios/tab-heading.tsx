import { useContext, type ReactNode } from "react";
import { LockKeyhole, LogOut } from "lucide-react";
import { Link, useLocation } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { useItems } from "@/lib/queries";
import { DeviceContext } from "./context";

export function Mode() {
  const { personal, bank } = useContext(DeviceContext)!;
  const items = useItems();
  const { pathname } = useLocation();
  if (!personal) return <span className="phone-mode">Sample</span>;
  if (bank.needsRestore) return null;
  const sandbox =
    (bank.account?.realm === "sandbox" && bank.account.connections.length) ||
    items.data?.some((i) => i.institutionName?.startsWith("Plaid Sandbox · "));
  if (bank.account?.realm !== "production" && !sandbox) return null;
  const label = sandbox ? "Sandbox" : "Live";
  if (pathname === "/accounts") return <span className="phone-mode phone-bank-mode">{label}</span>;
  return (
    <Link className="phone-mode" to="/settings?tab=connected">
      {label}
    </Link>
  );
}

export function LockButton() {
  const { personal } = useContext(DeviceContext)!;
  const { signOut } = useAuth();
  return (
    <button onClick={() => void signOut()} aria-label={personal ? "Lock Fin" : "Leave sample"}>
      {personal ? <LockKeyhole aria-hidden /> : <LogOut aria-hidden />}
    </button>
  );
}

export function TabHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="phone-tab-heading">
      <h1>{title}</h1>
      <Mode />
      <div className="phone-tools">
        {children}
        <LockButton />
      </div>
    </header>
  );
}
