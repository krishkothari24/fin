// Entirely synthetic two-page statements. Times, values, merchants and card
// identifiers are fixed test data, independent of any downloads or files.
function pdf(pages) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [" +
      pages.map((_, i) => 4 + i * 2 + " 0 R").join(" ") +
      "] /Count " +
      pages.length +
      " >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ];
  for (const page of pages) {
    const stream = page.join("\n") + "\n";
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents " +
        (objects.length + 2) +
        " 0 R >>",
      "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
    );
  }
  let body = "%PDF-1.4\n",
    xref = "0000000000 65535 f \n";
  for (const [i, obj] of objects.entries()) {
    xref += String(body.length).padStart(10, "0") + " 00000 n \n";
    body += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  }
  body +=
    "xref\n0 " +
    (objects.length + 1) +
    "\n" +
    xref +
    "trailer\n<< /Size " +
    (objects.length + 1) +
    " /Root 1 0 R >>\nstartxref\n" +
    body.length +
    "\n%%EOF\n";
  return Buffer.from(body);
}

export function cardPdf(
  year,
  {
    second = false,
    suffix = "1234",
    wrong = false,
    broken = false,
    interest = false,
    wrongTable = false,
    discontinuous = false,
  } = {},
) {
  const front = [],
    transactions = [];
  let page = front;
  const text = (x, y, s) => page.push("BT /F1 9 Tf " + x + " " + (792 - y) + " Td (" + s + ") Tj ET");
  const amount = (y, s) => text(587 - 5.4 * s.length, y, s);
  const dates = second
    ? "Jan 15, " + year + " - Feb 14, " + year
    : "Dec 15, " + (year - 1) + " - Jan 14, " + year;
  const header = () => {
    text(36, 30, "Capital One");
    text(340, 28, "Card ending in " + suffix);
    text(316, 43, dates + " | 31 days in Billing Cycle");
  };
  header();
  text(40, 112, "Private customer address");
  text(326, 89, "Account Summary");
  const open = second ? (discontinuous ? 42 : 41) : 40;
  const amounts = {
    "Previous Balance": "$" + open + ".00",
    Payments: "-$10.00",
    "Other Credits": "-$1.00",
    Transactions: "$10.00",
    "Cash Advances": "$0.00",
    "Fees Charged": "$2.00",
    "Interest Charged": interest ? "$1.00" : "$0.00",
    "New Balance": "$" + (open + 1 + Number(wrong) + Number(interest)) + ".00",
  };
  for (const [index, [name, value]] of Object.entries(amounts).entries()) {
    const y = 110 + index * 15;
    text(324, y, name);
    amount(y, value);
  }
  page = transactions;
  header();
  text(42, 75, "Transactions");
  function heading(y) {
    text(36, y, "Trans Date");
    text(96, y, "Post Date");
    text(160, y, "Description");
    text(538, y, "Amount");
  }
  const row = (y, purchase, posted, name, value) => {
    text(40, y, purchase);
    text(99, y, posted);
    text(160, y, name);
    amount(y, value);
  };
  const month = second ? "Feb" : "Jan";
  const account = "Person #" + (wrongTable ? "8888" : suffix) + ": ";
  text(38, 100, account + "Payments, Credits and Adjustments");
  heading(118);
  row(135, month + " 3", month + " 4", "Capital One Payment", "-$10.00");
  row(150, month + " 5", month + " 5", "Returned goods", "-$1.00");
  text(38, 179, account + "Transactions");
  heading(194);
  for (const y of [211, 227])
    row(y, second ? "Jan 31" : "Dec 31", month + " 2", "Cafe, Place 999999999", "$5.00");
  text(159, 241, "Private continuation");
  text(38, 260, account + "Total Transactions");
  amount(260, "$10.00");
  text(38, 276, "Total Transactions for This Period");
  amount(276, "$10.00");
  text(286, 310, "Fees");
  heading(326);
  row(345, month + " 6", month + " 7", "Service fee", broken ? "$3.00" : "$2.00");
  text(37, 365, "Total Fees for This Period");
  amount(365, "$2.00");
  return {
    name: second ? "beta.pdf" : "alpha.pdf",
    mimeType: "application/pdf",
    buffer: pdf([front, transactions]),
  };
}
export function cardCsv(year, options = {}) {
  const { suffix = "1234", cost = "5.00", extra = false, extend = false } = options;
  const row = [year - 1 + "-12-31", year + "-01-02", suffix, '"Cafe, Place"', "Dining", cost, ""].join(",");
  const csv = [
    "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit",
    row,
    row,
    year + "-01-03," + year + "-01-04," + suffix + ",Card Auto Payment,Payment,,10.00",
  ];
  if (extra) csv.push(row);
  if (extend) csv.push(year + "-02-16," + year + "-02-17," + suffix + ",Outside the cycle,Dining,8.00,");
  return { name: "export.csv", mimeType: "text/csv", buffer: Buffer.from("\ufeff" + csv.join("\r\n")) };
}
