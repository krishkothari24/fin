import { useState } from "react";
import { Link } from "react-router";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, ChevronRight, Ellipsis, FileUp, History, House, Pencil, Sigma } from "lucide-react";
import type { AccountDto } from "@fin/shared";
import { AccountIcon } from "@/components/account-icon";
import { SyncProgress } from "@/components/sync-progress";
import { accountIdentity, accountLabel } from "@/lib/account-label";
import { formatMoney } from "@/lib/format";
import type { ItemSummary } from "@/lib/queries";
import { PhoneSheet } from "./sheet";

export function PhoneAccountLink({ account }: { account: AccountDto }) {
  const { name, mask } = accountIdentity(account.name, account.mask);
  const debt = account.type === "credit" || account.type === "loan";
  const available = account.type === "depository" && account.deviceSyncedAt && account.availableBalance != null &&
    account.availableBalance !== account.currentBalance ? formatMoney(account.availableBalance,account.currency) : null;
  const path = account.type === "investment" ? "/investments" : "/transactions";
  const balance =
    account.currentBalance == null
      ? null
      : formatMoney((debt ? -1 : 1) * Number(account.currentBalance), account.currency);

  return (
    <Link className="account-link" to={path + "?account=" + account.id}>
      <AccountIcon account={account} digits={mask} />
      <span className="account-name">
        {name}
        {mask && <span className="sr-only"> ending in {mask}</span>}
        {available && <small className="available-cash">{available} available</small>}
        {account.isHidden && <small>Excluded from totals</small>}
      </span>
      <strong>
        {balance ?? (
          <>
            <span aria-hidden>—</span>
            <span className="sr-only">Balance unavailable</span>
          </>
        )}
      </strong>
    </Link>
  );
}

interface AccountActions {
  hiddenIds: Set<string>;
  rename: (account: AccountDto) => void;
  addHistory: (id: string) => void;
  toggleHome: (id: string) => void;
  toggleTotals: (account: AccountDto) => void;
}

function AccountOptions({ account, actions }: { account: AccountDto; actions: AccountActions }) {
  const [open, setOpen] = useState(false);
  const label = accountLabel(account.name, account.mask);
  const canImport =
    account.source === "plaid" &&
    account.currency === "USD" &&
    ["credit", "depository", "investment"].includes(account.type);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="account-options" aria-label={"Manage " + label}>
        <Ellipsis size={20} aria-hidden />
      </Dialog.Trigger>
      {open && (
        <PhoneSheet title={label} closeLabel="Close account options" dismiss={() => setOpen(false)}>
          <div className="panel account-actions">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                actions.rename(account);
              }}
            >
              <Pencil aria-hidden />
              Rename
              <ChevronRight aria-hidden />
            </button>
            {canImport && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  actions.addHistory(account.id);
                }}
              >
                <History aria-hidden />
                Add history
                <ChevronRight aria-hidden />
              </button>
            )}
            {account.source === "import" && (
              <Link to={"/import?account=" + account.id}>
                <FileUp aria-hidden />
                Update or import
                <ChevronRight aria-hidden />
              </Link>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={!account.isHidden && !actions.hiddenIds.has(account.id)}
              disabled={account.isHidden}
              onClick={() => actions.toggleHome(account.id)}
            >
              <House aria-hidden />
              Show on Home
              <span aria-hidden />
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={!account.isHidden}
              onClick={() => actions.toggleTotals(account)}
            >
              <Sigma aria-hidden />
              Include in totals
              <span aria-hidden />
            </button>
          </div>
        </PhoneSheet>
      )}
    </Dialog.Root>
  );
}

export function PhoneAccountGroup({
  item,
  accounts,
  collapsed,
  onToggle,
  total,
  actions,
}: {
  item: ItemSummary;
  accounts: AccountDto[];
  collapsed: boolean;
  onToggle: () => void;
  total?: string;
  actions: AccountActions;
}) {
  return (
    <section className="account-group">
      <h2>
        <button type="button" aria-expanded={!collapsed} onClick={onToggle}>
          <span>{item.institutionName || (item.source === "import" ? "Manual accounts" : "Bank")}</span>
          <ChevronDown size={16} aria-hidden />
          {total && <b>{total}</b>}
        </button>
      </h2>
      {item.status !== "good" ? (
        <Link className="account-alert" to="/settings?tab=connected">
          Check connection <ChevronRight size={16} aria-hidden />
        </Link>
      ) : (
        <SyncProgress item={item} />
      )}
      {!collapsed && (
        <div className="panel">
          {!accounts.length && <p className="p-4">No accounts yet.</p>}
          {accounts.map((account) => (
            <div className="account-line" key={account.id}>
              <PhoneAccountLink account={account} />
              <AccountOptions account={account} actions={actions} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
