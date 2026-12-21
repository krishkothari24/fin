import { ChatPlan } from "@fin/shared";

const normalized = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const phrase = (text: string, part: string) => (" " + text + " ").includes(" " + part + " ");
const generic = new Set([
  "account",
  "cash",
  "brokerage",
  "investment",
  "checking",
  "savings",
  "bank",
  "stock",
  "equity",
  "card",
  "total",
  "market",
  "fund",
  "retirement",
  "portfolio",
  "individual",
  "credit",
  "debit",
  "balance",
  "visa",
]);

type Security = { tickerSymbol: string | null; name: string | null };
type Account = { id: string; name: string; institutionName: string | null };

/** Resolve text against records AFTER the model call. No list of accounts
 * or securities needs to leave the database-backed request context. */
export function securityReference(q: string, securities: Security[]) {
  const text = normalized(q);
  const possible = new Set<string>();
  for (const security of securities) {
    const code = security.tickerSymbol?.toUpperCase();
    if (!code) continue;
    const symbol = normalized(code);
    if (symbol.length > 1 && !generic.has(symbol) && phrase(text, symbol)) possible.add(code);
    const name = normalized(security.name ?? "");
    if (name.length > 2 && !generic.has(name) && phrase(text, name)) possible.add(code);
    // Accept common legal suffixes without guessing between similar fund names.
    const short = name.replace(
      / (?:incorporated|inc|company|corporation|corp|plc|co|ltd)(?: class [abc])?$/,
      "",
    );
    if (short.length >= 4 && !generic.has(short) && phrase(text, short)) possible.add(code);
  }
  if (possible.size === 1) return [...possible][0];
  return undefined;
}

export function bankReference(q: string, plan: ChatPlan, accounts: Account[]) {
  const text = normalized(q.replace(/["“][^"”]+["”]/g, ""));
  const accountPhrase = /\b(?:card|account|checking|savings|bank|amex|visa|mastercard)\b/.test(text);
  const names = new Map<string, string>();
  for (const { name, institutionName } of accounts) {
    for (const candidate of [name, institutionName]) {
      if (candidate) names.set(normalized(candidate), candidate);
    }
  }
  const candidates = [...names.keys()].filter((label) => {
    if (label.length < 3 || generic.has(label)) return false;
    return (
      phrase(text, label) && (accountPhrase || phrase(text, "my " + label) || phrase(text, "on " + label))
    );
  });
  const independent = candidates.filter(
    (label) => !candidates.some((other) => other !== label && phrase(other, label)),
  );
  if (independent.length > 1) {
    // A card name and the institution that issued it describe one account.
    const namedAccounts = accounts.filter((a) => independent.includes(normalized(a.name)));
    if (
      namedAccounts.length !== 1 ||
      !independent.every((label) =>
        [normalized(namedAccounts[0].name), normalized(namedAccounts[0].institutionName ?? "")].includes(
          label,
        ),
      )
    )
      return null;
    independent.splice(0, independent.length, normalized(namedAccounts[0].name));
  }
  let account = names.get(independent[0]);
  if (!account && phrase(text, "amex"))
    account = accounts.some((a) =>
      normalized([a.name, a.institutionName].join(" ")).includes("american express"),
    )
      ? "American Express"
      : "Amex";
  if (!account && phrase(text, "credit card")) account = "credit card";
  if (!account && phrase(text, "visa")) account = "visa";
  if (!account && phrase(text, "mastercard")) account = "mastercard";
  account ??= plan.account;
  if (!account) return;
  plan.account = account;
  const term = normalized(plan.term ?? "")
    .replace(/^(?:my |the )/, "")
    .replace(/ (?:card|account)$/, "");
  if (term && (normalized(account).includes(term) || term === "amex" || term === "credit" || term === "card"))
    delete plan.term;
  const label = normalized(account);
  if (generic.has(label) || label === "credit card") return;
  const named = accounts.filter((a) => normalized(a.name) === label);
  if (named.length > 1) return null;
  const selected = named.length
    ? named
    : accounts.filter((a) => normalized(a.institutionName ?? "") === label);
  if (selected.length) return selected.map((a) => a.id);
}
