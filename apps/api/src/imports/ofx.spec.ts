import { readOfx } from "@fin/shared";
import { parseImport } from "./parse";
const legacy = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
CHARSET:1252

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>
<CURDEF>USD
<BANKACCTFROM><BANKID>111222333<ACCTID>444455556666<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20240602120000.000[-4:EDT]<DTUSER>20240531084219
<TRNAMT>-6.85<FITID>444455556666-01<NAME>Caf\xe9, Bar &amp; Grill</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20240602<TRNAMT>2.25<FITID>444455556666-02<MEMO>Refund</STMTTRN>
</BANKTRANLIST>
<BANKTRANLISTP><STMTTRNP><TRNAMT>-87<NAME>Pending</STMTTRNP></BANKTRANLISTP>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="220"?>
<OFX><CCSTMTRS><CURDEF>USD</CURDEF><BANKTRANLIST>
<STMTTRN><DTPOSTED>20250315</DTPOSTED><TRNAMT>-502.15</TRNAMT>
<FITID>001187</FITID><NAME>A &amp; B &quot;Market&quot;</NAME></STMTTRN>
</BANKTRANLIST></CCSTMTRS></OFX>`;
const read = (input: string) => readOfx(Buffer.from(input, "latin1"), "depository");
it("keeps bank details and source IDs out of imported data and excludes pending transactions", async () => {
  const result = await read(legacy);
  expect(result).toMatchObject({ count: 2, pending: 1, suffix: "6666" });
  expect(result.csv).not.toMatch(/111222333|444455556666|Pending/);
  const rows = parseImport({ kind: "transactions", csv: result.csv });
  expect(rows[0]).toMatchObject({
    date: "2024-06-02",
    authorizedDate: "2024-05-31",
    time: "08:42",
    name: "Café, Bar & Grill",
    amount: "6.85",
  });
  expect(rows[1]).toMatchObject({ name: "Refund", amount: "-2.25", time: null });
  expect((await read(legacy)).csv).toEqual(result.csv);
});
it("reads explicitly closed XML fields without using the posting time as the purchase time", async () => {
  const result = await readOfx(Buffer.from(xml), "credit");
  expect(parseImport({ kind: "transactions", csv: result.csv })[0]).toMatchObject({
    date: "2025-03-15",
    name: 'A & B "Market"',
    amount: "502.15",
    time: null,
    authorizedDate: null,
  });
});
it.each([
  xml,
  legacy.replace("USD", "EUR"),
  legacy.replace("<NAME>", "<CORRECTFITID>previous<NAME>"),
  legacy.replace("</OFX>", "<STMTRS></STMTRS></OFX>"),
  legacy.replace("</STMTTRN>", ""),
  legacy.replace("<TRNAMT>-6.85", "<TRNAMT>5<TRNAMT>-6.85"),
  legacy.replace("<FITID>444455556666-01", ""),
  "<!DOCTYPE OFX>" + legacy,
  legacy.slice(0, -8),
])("rejects ambiguous, incomplete or unsupported statement %#", async (input) => {
  await expect(read(input)).rejects.toThrow();
});
