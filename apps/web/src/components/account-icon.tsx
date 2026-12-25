import { ChartNoAxesCombined, CreditCard, Landmark, Wallet } from "lucide-react";
import type { AccountDto } from "@fin/shared";

export function AccountIcon({ account }: { account: AccountDto }) {
  const debt = ["credit", "loan"].includes(account.type);
  const investment = account.type === "investment";
  const Icon = debt
    ? CreditCard
    : investment
      ? ChartNoAxesCombined
      : account.subtype === "savings"
        ? Wallet
        : Landmark;
  const tone = debt
    ? "bg-[#fff1e7] text-[#ad501d]"
    : investment
      ? "bg-violet-400/10 text-violet-700"
      : "bg-accent/10 text-accent";
  return (
    <span aria-hidden className={"grid size-8 shrink-0 place-items-center rounded-full " + tone}>
      <Icon size={16} />
    </span>
  );
}
