import { BadRequestException, ConflictException } from "@nestjs/common";
import {
  CreditAccountSubtype,
  DepositoryAccountSubtype,
  InvestmentAccountSubtype,
  type AccountBase,
  type InvestmentAccount,
  type LinkTokenAccountFilters,
} from "plaid";
import type { TrialLinkKind } from "@fin/shared";

// The private launcher can report progress without accessing a browser
// session or asking for any institution IDs, account data or credentials.
export function trialProgress(
  state:
    | "link-ready"
    | "link-unavailable"
    | "selection-missing"
    | "selection-mismatch"
    | "connected"
    | "selecting"
    | "unchanged"
    | "selection-updated"
    | "refresh"
    | "waiting"
    | "synced"
    | "investments-synced"
    | "incomplete"
    | "needs-review"
    | "disconnected",
) {
  if (process.env.FIN_LOCAL_TRIAL && process.connected) process.send?.({ trial: state }, () => {});
}

export const trialFilters: Record<TrialLinkKind, LinkTokenAccountFilters> = {
  bank: {
    depository: { account_subtypes: [DepositoryAccountSubtype.All] },
    credit: { account_subtypes: [CreditAccountSubtype.All] },
  },
  brokerage: { investment: { account_subtypes: [InvestmentAccountSubtype.All] } },
};

export type PinnedAccount = { plaidAccountId: string; type: string; subtype: string | null };
export type TrialHandoff = {
  kind: TrialLinkKind;
  linkToken: string;
  accountIds?: string[];
  reviewLabels?: string[];
  pickerShown?: boolean;
  confirmed?: boolean;
  institutionId?: string;
  removeAccountId?: string;
  assertActive: () => void;
};

export function stopTrialSelection(reason: "missing" | "mismatch"): never {
  const message = {
    missing:
      "Plaid didn’t confirm which accounts were shared. Review the institution’s connected apps and the latest Link session in Plaid Dashboard before you retry.",
    mismatch:
      "Plaid’s account details didn’t match your selection. Check the account types and permissions before you retry.",
  };
  trialProgress(`selection-${reason}`);
  throw new BadRequestException(
    message[reason] + " Fin didn’t request an access token or import any accounts.",
  );
}

export function validTrialId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 256 && id.trim() === id;
}

// These labels are only for the original unlocked tab. Never send account
// IDs or full account numbers to it, and never use display labels as IDs.
export function reviewLabel(
  account: { name?: unknown; subtype?: unknown; mask?: unknown } | null,
  index: number,
) {
  const text = (value: unknown) =>
    typeof value === "string"
      ? value
          .replace(/[\p{Cc}\p{Cf}]/gu, " ")
          .replace(/\d{5,}/g, "••••")
          .trim()
          .slice(0, 80)
      : "";
  const label = text(account?.name) || text(account?.subtype) || "Account " + (index + 1);
  return typeof account?.mask === "string" && /^[a-z0-9]{2,4}$/i.test(account.mask)
    ? label + " · ••" + account.mask
    : label;
}

type PlaidAccount = AccountBase | InvestmentAccount;

export function validSelection(ids: string[]) {
  return ids.length > 0 && ids.every(validTrialId) && new Set(ids).size === ids.length;
}

// The selected product determines the API to use. The person using Link
// determines the number and combination of accounts in that product.
function scope(accounts: PinnedAccount[]): TrialLinkKind | undefined {
  if (!validSelection(accounts.map((a) => a.plaidAccountId))) return;
  if (accounts.every((a) => a.type === "investment")) return "brokerage";
  if (accounts.every((a) => a.type === "depository" || a.type === "credit")) return "bank";
}

export function pinnedKind(accounts: PinnedAccount[]): TrialLinkKind {
  const kind = scope(accounts);
  if (!kind) throw new ConflictException("Unverified connection. Use Disconnect before continuing.");
  return kind;
}

// Some Link workflows return no account list to the browser. Only Plaid's
// result for this exact handoff can supply the missing selection. Do not
// filter out additional accounts, or guess from a mask or an account name.
export function verifySessionAccounts(
  kind: TrialLinkKind,
  rows: { id?: string; type?: string; subtype?: string }[],
) {
  if (!Array.isArray(rows) || rows.length === 0) stopTrialSelection("missing");
  const pins = rows.map((row) => {
    if (!validTrialId(row?.id)) stopTrialSelection("mismatch");
    return { plaidAccountId: row.id, type: row.type ?? "", subtype: row.subtype ?? null };
  });
  if (scope(pins) !== kind) stopTrialSelection("mismatch");
  return pins.map((p) => p.plaidAccountId);
}

// Compare the Link selection with the independent response from Plaid. A
// missing, duplicated, substituted or extra account fails the entire import.
export function checkTrialAccounts(kind: TrialLinkKind, accounts: PlaidAccount[], ids: string[]) {
  const actual = accounts.map((r) => ({
    plaidAccountId: r.account_id,
    type: r.type,
    subtype: r.subtype ?? null,
  }));
  const selected = new Set(ids);
  if (
    scope(actual) !== kind ||
    !kind ||
    selected.size !== ids.length ||
    accounts.length !== ids.length ||
    accounts.some((a) => !selected.has(a.account_id) || a.balances.iso_currency_code !== "USD")
  )
    throw new BadRequestException("The selected USD accounts did not match. No new account data was saved.");
}

export function checkPinnedAccounts(pins: PinnedAccount[], accounts: PlaidAccount[]) {
  checkTrialAccounts(
    pinnedKind(pins),
    accounts,
    pins.map((a) => a.plaidAccountId),
  );
  const expected = new Map(pins.map((pin) => [pin.plaidAccountId, pin]));
  if (
    accounts.some((a) => {
      const pin = expected.get(a.account_id);
      return pin?.type !== a.type || pin?.subtype !== (a.subtype ?? null);
    })
  )
    throw new BadRequestException("Account type changed. Sync stopped for your protection.");
}

// Only the exact, previously verified list is eligible for a second look.
// An unknown account, changed subtype, duplicate or currency mismatch must
// stop the update even if a later response might look correct.
export function checkAccountUpdate(
  kind: TrialLinkKind,
  previous: PinnedAccount[],
  accounts: PlaidAccount[],
  ids: string[],
): "previous" | "selected" {
  const selected = new Set(ids);
  if (accounts.length !== ids.length || accounts.some((a) => !selected.has(a.account_id))) {
    checkPinnedAccounts(previous, accounts);
    return "previous";
  }
  checkTrialAccounts(kind, accounts, ids);
  const retained = previous.filter((p) => selected.has(p.plaidAccountId));
  if (retained.length) {
    const kept = new Set(retained.map((p) => p.plaidAccountId));
    checkPinnedAccounts(
      retained,
      accounts.filter((a) => kept.has(a.account_id)),
    );
  }
  return "selected";
}
