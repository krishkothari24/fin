// Restricted statement reader for downloaded bank/card OFX and QFX files.
// Read raw text as data only. No XML entity resolution or external resources.
// OFX 1.x omits closing tags for scalar values. Aggregate delimiters are
// required in both versions, including for each posted STMTTRN.
type Row = Map<string, string>;
const fields = new Set(["TRNAMT", "FITID", "DTPOSTED", "DTUSER", "NAME", "MEMO", "CHECKNUM"]);
const invalid = () => new Error("Incomplete OFX statement. Export one bank or card account, or use CSV.");
const quoted = (s: string) => '"' + s.replaceAll('"', '""') + '"';
function textContent(raw: string) {
  const named: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
  return raw
    .trim()
    .replace(/&(amp|quot|apos|lt|gt|#\d{1,7}|#x[0-9a-f]{1,6});/gi, (_, symbol: string) => {
      if (symbol.startsWith("#")) {
        const hex = symbol[1]?.toLowerCase() === "x";
        const code = Number.parseInt(symbol.slice(hex ? 2 : 1), hex ? 16 : 10);
        if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code < 32) throw invalid();
        return String.fromCodePoint(code);
      }
      return named[symbol.toLowerCase()];
    })
    .replace(/\s+/g, " ");
}
function dateTime(raw: string) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:(\d\d)(\d\d)(\d\d)(?:\.\d{1,9})?)?(?:\[[^\]]{1,35}\])?$/.exec(raw);
  if (!m) throw new Error("Check the dates in your OFX statement.");
  return {
    date: m[1] + "-" + m[2] + "-" + m[3],
    time: m[4] && m[4] + m[5] + m[6] !== "000000" ? m[4] + ":" + m[5] : "",
  };
}
function decode(bytes: Uint8Array) {
  const header = new TextDecoder().decode(bytes.subarray(0, 650));
  const encoding = /(?:CHARSET\s*:\s*(?:windows-)?1252|encoding=["'](?:windows-1252|ISO-8859-1)["'])/i.test(
    header,
  )
    ? "windows-1252"
    : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw Error("Export the statement as UTF-8 or Windows-1252.");
  }
}
async function identifier(value: string) {
  // Some institutions embed an account number inside the transaction ID.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return "ofx-" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
export async function readOfx(bytes: Uint8Array, accountType: string) {
  if (bytes.length > 1500000) throw Error("Use an OFX or QFX file under 1.5 MB.");
  const raw = decode(bytes);
  if (/<!(?:DOCTYPE|ENTITY|\[CDATA)|\x00/i.test(raw)) throw invalid();
  const root = raw.search(/<OFX\s*>/i);
  if (root < 0 || root > 4096) throw invalid();
  let row: Row | undefined;
  const rows: Row[] = [];
  let currency = "",
    suffix = "",
    pending = 0,
    seenStatement = false,
    seenList = false;
  const stack: string[] = [];
  let pos = root;
  const tags = new Set(["OFX", "STMTRS", "CCSTMTRS", "BANKTRANLIST", "STMTTRN"]);
  while (pos < raw.length) {
    const end = raw.indexOf(">", pos);
    if (end === -1 || end > pos + 80) throw invalid();
    const match = /^<(\/?)([a-z][\w.-]*)\s*>$/i.exec(raw.slice(pos, end + 1));
    if (!match) throw invalid();
    const tag = match[2].toUpperCase();
    const closed = Boolean(match[1]);
    const next = raw.indexOf("<", end + 1);
    const value = raw.slice(end + 1, next < 0 ? raw.length : next).trim();
    pos = next < 0 ? raw.length : next;
    if (tags.has(tag)) {
      if (value) throw invalid();
      if (closed) {
        if (stack.pop() !== tag) throw invalid();
        if (tag === "OFX" && pos !== raw.length) throw invalid();
        if (tag === "STMTTRN") {
          if (!row) throw invalid();
          rows.push(row);
          row = undefined;
        }
      } else {
        if (tag === "OFX" && stack.length) throw invalid();
        if (tag === "STMTRS" || tag === "CCSTMTRS") {
          if (seenStatement || stack.at(-1) !== "OFX") throw Error("Choose one account per OFX or QFX file.");
          if (tag === "CCSTMTRS" ? accountType !== "credit" : accountType !== "depository")
            throw Error(
              "This statement is for a different account type. Select the matching bank or credit card.",
            );
          seenStatement = true;
        }
        if (tag === "BANKTRANLIST") {
          if (seenList || !["STMTRS", "CCSTMTRS"].includes(stack.at(-1) ?? "")) throw invalid();
          seenList = true;
        }
        if (tag === "STMTTRN") {
          if (stack.at(-1) !== "BANKTRANLIST" || row) throw invalid();
          if (rows.length >= 5000)
            throw Error("Split the statement into files of at most 5,000 posted entries.");
          row = new Map();
        }
        stack.push(tag);
      }
      continue;
    }
    if (closed) continue;
    if (["INVSTMTRS", "LOANSTMTRS", "CORRECTFITID", "CORRECTACTION"].includes(tag))
      throw Error(
        "This file contains an unsupported statement or correction. Review the entries and use CSV.",
      );
    if (tag === "STMTTRNP") pending++;
    if (tag === "CURDEF") {
      if (currency || value.toUpperCase() !== "USD") throw Error("Only a single USD statement is supported.");
      currency = "USD";
    }
    if (tag === "ACCTID" && (stack.at(-1) === "STMTRS" || stack.at(-1) === "CCSTMTRS")) {
      const digits = value.replace(/\D/g, "");
      if (digits.length >= 4) suffix = digits.slice(-4);
    }
    if (row && tag === "CURRENCY") throw Error("Convert foreign-currency entries to USD and import via CSV.");
    if (row && fields.has(tag)) {
      if (row.has(tag) || value.length > 1024) throw invalid();
      row.set(tag, textContent(value));
    }
  }
  if (stack.length || !seenStatement || !seenList || !currency) throw invalid();
  if (!rows.length) throw Error("No posted transactions found. Pending entries are skipped.");
  const lines = await Promise.all(
    rows.map(async (r, index) => {
      const id = r.get("FITID");
      const amount = r.get("TRNAMT");
      const name = r.get("NAME") || r.get("MEMO") || (r.get("CHECKNUM") ? "Check " + r.get("CHECKNUM") : "");
      if (!id || !name || !amount || !/^[-+]?\d+(?:\.\d+)?$/.test(amount))
        throw Error("Check the ID, description and amount on statement entry " + (index + 1) + ".");
      const posted = dateTime(r.get("DTPOSTED") ?? "");
      const purchase = r.get("DTUSER") ? dateTime(r.get("DTUSER")!) : undefined;
      return [posted.date, purchase?.date ?? "", purchase?.time ?? "", name, amount, await identifier(id)]
        .map(quoted)
        .join(",");
    }),
  );
  const csv = ["Post Date,Transaction Date,Time,Description,Amount,ID", ...lines].join("\n");
  if (csv.length > 1500000) throw Error("Split this statement into smaller date ranges.");
  return { csv, suffix, count: lines.length, pending };
}
