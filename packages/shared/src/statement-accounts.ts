// Use the same grouping rules in the preflight and API. The grouping key
// may contain full account numbers. It stays in this function.
const accountColumns = new Set([
  "account",
  "accountname",
  "accountnumber",
  "accountno",
  "accountid",
  "accounttype",
  "accountending",
  "accountendingin",
  "accountlast4",
  "acct",
  "acctnumber",
  "acctno",
  "acctid",
  "acctname",
  "bankaccount",
  "bankaccountnumber",
  "brokerageaccount",
  "brokerageaccountnumber",
  "card",
  "cardnumber",
  "cardno",
  "cardending",
  "cardendingin",
  "cardlast4",
  "creditcardnumber",
  "iban",
]);
const privateColumns = new Set([
  "routing",
  "routingnumber",
  "bankroutingnumber",
  "routingno",
  "aba",
  "abanumber",
  "bic",
  "swift",
  "swiftcode",
  "cardholder",
  "cardholdername",
  "accountholder",
  "accountholdername",
]);
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

function mask(value: string, column: string) {
  if (!value) return "";
  if (
    ["account", "accountname", "accounttype", "acctname", "card"].includes(column) &&
    /^[a-zA-Z &()'._-]{2,50}$/.test(value)
  )
    return value;
  const compact = value.replace(/[^a-zA-Z0-9]/g, "");
  return compact.length >= 4 ? "••••" + compact.slice(-4) : "••••";
}
type Group = { label: string; rows: string[][] };

export function statementAccounts(headers: string[], rows: string[][]) {
  const normalized = headers.map(normalize);
  const sources: number[] = [],
    keep: number[] = [];
  for (const [index, name] of normalized.entries()) {
    if (accountColumns.has(name)) sources.push(index);
    else if (!privateColumns.has(name)) keep.push(index);
  }
  if (!sources.length && keep.length === headers.length) return null;
  const groups = new Map<string, Group>();
  const project = (row: string[]) => keep.map((i) => row[i] ?? "");
  for (const row of rows) {
    const fields = sources.map((i) => row[i]?.trim() ?? "");
    const key = JSON.stringify(fields);
    let group = groups.get(key);
    if (!group) {
      const parts = fields.map((field, i) => mask(field, normalized[sources[i]])).filter(Boolean);
      group = { label: [...new Set(parts)].join(" · "), rows: [] };
      groups.set(key, group);
    }
    group.rows.push(project(row));
  }
  const accounts = [...groups.values()];
  if (accounts.length > 1 && accounts.some((g) => !g.label))
    throw Error(
      "Some rows have no source account. Fill in the missing account identifiers or export one account at a time.",
    );
  return { headers: project(headers), accounts };
}
