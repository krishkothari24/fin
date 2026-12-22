import { getDocument, PDFWorker } from "pdfjs-dist";
import { StatementError, statementPdfOptions, statementTextPages } from "./statement-pdf";
import { combineWellsStatements, parseWellsStatement } from "./wells-statement";
import { combineCapitalOne, parseCapitalOneStatement } from "./capital-one";

// Never pass a URL to PDF.js, render a page, enable PDF scripting, or start
// its in-page worker fallback. The launcher serves this one module locally.
async function readOne(file: File, signal: AbortSignal) {
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if (new TextDecoder().decode(data.subarray(0, 5)) !== "%PDF-")
    throw new StatementError("Use an original PDF downloaded from your bank.");
  const port = new Worker("/statement-pdf.worker.mjs", {
    type: "module",
    credentials: "omit",
  });
  const worker = PDFWorker.create({ port, verbosity: 0 });
  let task: ReturnType<typeof getDocument> | undefined;
  let timer: number | undefined;
  let stop!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(new StatementError("Couldn’t finish reading this PDF. Try a smaller file or CSV."));
  });
  try {
    port.onerror = stop;
    signal.addEventListener("abort", stop, { once: true });
    timer = window.setTimeout(stop, 12000);
    task = getDocument({
      data,
      worker,
      ...statementPdfOptions,
    });
    const doc = await Promise.race([task.promise, stopped]);
    const pages = await Promise.race([statementTextPages(doc), stopped]);
    return pages;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    // A damaged document can leave destroy waiting for a worker reply.
    // Terminate the dedicated worker even when its parser is unresponsive.
    void task?.destroy().catch(() => {});
    worker.destroy();
    port.terminate();
  }
}

export async function readStatementFiles(
  files: File[],
  suffix: string,
  balances: boolean,
  signal: AbortSignal,
  capitalOne: boolean,
) {
  const pdfs = files.filter((f) => /\.pdf$/i.test(f.name));
  const exports = files.filter((f) => /\.csv$/i.test(f.name));
  if (
    pdfs.length !== files.length &&
    (!capitalOne || balances || exports.length !== 1 || pdfs.length + 1 !== files.length)
  )
    throw new StatementError(
      capitalOne && !balances
        ? "Choose monthly PDFs and at most one matching CSV."
        : "Choose only PDF statements together.",
    );
  if (!pdfs.length || pdfs.length > 26 || pdfs.reduce((sum, f) => sum + f.size, 0) > 60_000_000)
    throw new StatementError("Choose up to 26 monthly PDFs totaling at most 60 MB.");
  if (pdfs.some((f) => f.size > 5_000_000)) throw new StatementError("Use monthly PDFs up to 5 MB each.");
  if (exports[0]?.size > 1_500_000) throw new StatementError("Choose a CSV of up to 1.5 MB.");
  const wells = [],
    cards = [];
  for (const [index, file] of pdfs.entries()) {
    signal.throwIfAborted();
    try {
      const pages = await readOne(file, signal);
      if (capitalOne) cards.push(parseCapitalOneStatement(pages, suffix));
      else wells.push(parseWellsStatement(pages, suffix));
    } catch (error) {
      const message =
        error instanceof StatementError
          ? error.message
          : "Use an unlocked, text-based monthly statement or a CSV export.";
      throw new StatementError("PDF " + (index + 1) + " of " + pdfs.length + " · " + message);
    }
  }
  if (!capitalOne) return combineWellsStatements(wells, balances);
  const csv = exports[0]
    ? new TextDecoder("utf-8", { fatal: true }).decode(await exports[0].arrayBuffer())
    : undefined;
  signal.throwIfAborted();
  return combineCapitalOne(cards, csv, balances);
}
