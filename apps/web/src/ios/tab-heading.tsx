import { useContext, type ReactNode } from "react";
import { ChevronLeft, LockKeyhole, LogOut } from "lucide-react";
import { useNavigate } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import { useItems } from "@/lib/queries";
import { DeviceContext } from "./context";

export function WorkspaceBadge() {
  const { personal, bank } = useContext(DeviceContext)!;
  const items = useItems();
  if (!personal) return <span className="phone-mode">Sample</span>;
  const sandbox =
    bank.account?.realm === "sandbox" ||
    items.data?.some((i) => i.institutionName?.startsWith("Plaid Sandbox · "));
  return sandbox ? <span className="phone-mode">Sandbox</span> : null;
}

export function BackButton({ compact = false }: { compact?: boolean }) {
  const navigate = useNavigate();
  return (
    <button className="phone-back" aria-label="Back" onClick={() => void navigate(-1)}>
      <ChevronLeft size={23} aria-hidden />
      {!compact && "Back"}
    </button>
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

export function TabHeading({ title, back, children }: { title: string; back?: boolean; children?: ReactNode }) {
  return (
    <header className="phone-tab-heading">
      {back && <BackButton compact />}
      <h1>{title}</h1>
      <div className="phone-tools">
        {children}
        <LockButton />
      </div>
    </header>
  );
}
