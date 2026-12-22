import { strict as assert } from "node:assert";
import { expect } from "@playwright/test";

// Minimal synthetic US Letter fixture, Courier at 10pt. No bank files or
// external scripts, fonts or PDF generators are required by the test.
export function wellsPdf(
  year,
  may = false,
  account = "12345001122",
  closing = "118.00",
  activeSavings = false,
) {
  const commands = [];
  function text(x, y, s) {
    commands.push("BT /F1 10 Tf " + x + " " + (792 - y) + " Td (" + s + ") Tj ET");
  }
  const right = (x, y, s) => text(x - 6 * s.length, y, s);
  const month = may ? "5" : "4";
  const last = may ? "31" : "30";
  text(36, 35, (may ? "May 31, " : "April 30, ") + year);
  text(36, 65, "Wells Fargo Checking");
  text(36, 95, "Statement period activity summary");
  text(356, 92, "Account number: " + account);
  text(65, 108, "Beginning balance on " + month + "/1");
  right(327, 108, may ? "$118.00" : "$100.00");
  text(65, 120, "Deposits/Additions");
  right(327, 120, "20.00");
  text(65, 132, "Withdrawals/Subtractions");
  right(327, 132, "- 2.00");
  text(65, 146, "Ending balance on " + month + "/" + last);
  right(327, 146, may ? "$136.00" : "$" + closing);
  text(36, 174, "Transaction history");
  text(63, 196, "Date");
  text(150, 196, "Description");
  right(434, 196, "Additions");
  right(503, 196, "Subtractions");
  text(62, 208, month + "/3");
  text(150, 208, "Refund, Grocery");
  right(434, 208, "20.00");
  text(150, 220, "Private continuation");
  text(62, 232, month + "/3");
  text(150, 232, "Cafe 1111111111");
  right(503, 232, "2.00");
  right(566, 232, may ? "136.00" : "118.00");
  text(62, 250, "Totals");
  right(434, 250, "$20.00");
  right(503, 250, "$2.00");
  if (activeSavings) text(36, 280, "Transaction History (continued)");
  text(36, 300, "Wells Fargo Savings");
  text(36, 320, "Statement period activity summary");
  text(356, 317, "Account number: 12345678999");
  text(65, 335, "Beginning balance on " + month + "/1");
  right(327, 335, "$900.00");
  text(65, 348, "Deposits/Additions");
  right(327, 348, activeSavings ? "10.00" : "0.00");
  text(65, 360, "Withdrawals/Subtractions");
  right(327, 360, activeSavings ? "- 4.00" : "0.00");
  text(65, 374, "Ending balance on " + month + "/" + last);
  right(327, 374, activeSavings ? "$906.00" : "$900.00");
  if (activeSavings) {
    text(36, 398, "Transaction history");
    text(62, 424, "Date");
    text(101, 424, "Description");
    right(428, 412, "Deposits/");
    right(428, 424, "Additions");
    text(432, 412, "Withdrawals/Subtra");
    right(498, 424, "ctions");
    right(563, 424, "balance");
    text(62, 438, month + "/5");
    text(101, 438, "Interest");
    right(428, 438, "10.00");
    right(563, 438, "910.00");
    for (const y of [450, 462]) {
      text(62, y, month + "/7");
      text(101, y, "Two identical purchases");
      right(498, y, "2.00");
    }
    right(563, 462, "906.00");
    text(62, 475, "Totals");
    right(428, 475, "$10.00");
    right(498, 475, "$4.00");
  }
  const stream = commands.join("\n") + "\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
  ];
  let body = "%PDF-1.4\n",
    xref = "0000000000 65535 f \n";
  for (const [i, obj] of objects.entries()) {
    xref += String(body.length).padStart(10, "0") + " 00000 n \n";
    body += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  }
  body +=
    "xref\n0 6\n" + xref + "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + body.length + "\n%%EOF\n";
  return { name: month + ".pdf", mimeType: "application/pdf", buffer: Buffer.from(body) };
}

export async function checkWellsPdf(page, dialog, today) {
  const year = Number(today.slice(0, 4)) - 1;
  const file = dialog.locator("input[type=file]");
  const preview = dialog.getByRole("button", { name: "Preview import" });
  const sent = [];
  const record = (r) => {
    if (r.method() === "POST" && r.url().endsWith("/history")) sent.push(r.postData());
  };
  page.on("request", record);
  const april = wellsPdf(year),
    may = wellsPdf(year, true);
  await file.setInputFiles(wellsPdf(year, false, "12345005566"));
  await expect(dialog.getByRole("alert")).toContainText("match exactly one account");
  await expect(preview).toBeDisabled();
  await file.setInputFiles([may, wellsPdf(year, false, undefined, "127.00")]);
  await expect(dialog.getByRole("alert")).toContainText("Statement totals");
  await expect(preview).toBeDisabled();
  await file.setInputFiles([april, april]);
  await expect(dialog.getByRole("alert")).toContainText("overlap");
  await file.setInputFiles([may, april]);
  await expect(dialog.getByText(/Totals checked for 2 statements/)).toBeVisible();
  assert.equal(sent.length, 0);
  await preview.click();
  await expect(dialog.getByText(/4 of 4 rows/)).toBeVisible();
  await expect(dialog.getByText(/Fin read 4 posted transactions for this account/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Import rows" })).toBeDisabled();
  assert.equal(sent.length, 1);
  assert.match(JSON.parse(sent[0]).csv, /Refund, Grocery".*,20\.00/);
  assert.match(JSON.parse(sent[0]).csv, /Cafe ••••",-2\.00/);
  await dialog.getByRole("button", { name: "Balance history" }).click();
  await file.setInputFiles([april, may]);
  await expect(dialog.getByText(/2 closing balances/)).toBeVisible();
  await preview.click();
  await expect(dialog.getByText(/2 of 2 rows/)).toBeVisible();
  assert.equal(JSON.parse(sent[1]).csv, "Date,Balance\n" + year + "-04-30,118.00\n" + year + "-05-31,136.00");
  assert.doesNotMatch(sent.join(""), /%PDF|12345001122|12345678999|900\.00|Private continuation|1111111111/);
  await dialog.getByRole("button", { name: "Transactions" }).click();
  page.off("request", record);
  console.log(
    "Verified local PDF matching, reconciliation, overlap rejection, multi-file ordering and preview privacy.",
  );
}
