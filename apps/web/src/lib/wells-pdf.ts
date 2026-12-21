import { getDocument, PDFWorker } from "pdfjs-dist";
import {
  combineWellsStatements,
  parseWellsStatement,
  StatementError,
  type StatementText,
} from "./wells-statement";

// Never pass a URL to PDF.js, render a page, enable PDF scripting, or start
// its in-page worker fallback. The launcher serves this one module locally.
async function readOne(file: File, suffix: string, signal: AbortSignal) {
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if (new TextDecoder().decode(data.subarray(0, 5)) !== "%PDF-")
    throw new StatementError("Use an original PDF downloaded from Wells Fargo.");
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
      verbosity: 0,
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      useWasm: false,
      disableWorkerRendering: true,
      useWorkerFetch: false,
      stopAtErrors: true,
      disableRange: true,
      disableStream: true,
      disableAutoFetch: true,
      maxImageSize: 0,
    });
    const doc = await Promise.race([task.promise, stopped]);
    if (doc.numPages > 40) throw new StatementError("Choose a monthly statement of up to 40 pages.");
    const pages: StatementText[][] = [];
    let chars = 0,
      pieces = 0;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await Promise.race([doc.getPage(i), stopped]);
      const view = page.getViewport({ scale: 1 });
      if (view.rotation || Math.abs(view.width - 612) > 2 || Math.abs(view.height - 792) > 2)
        throw new StatementError("Choose an original, unrotated US Letter statement.");
      const { items } = await Promise.race([page.getTextContent(), stopped]);
      const blocks: StatementText[] = [];
      for (const item of items) {
        if (!("str" in item) || !item.str.trim()) continue;
        chars += item.str.length;
        if (++pieces > 40000 || chars > 500000 || item.str.length > 2000)
          throw new StatementError("Too much text in this PDF. Use a bank export instead.");
        const [x, y] = view.convertToViewportPoint(item.transform[4], item.transform[5]);
        blocks.push({ text: item.str.trim(), x, y, right: x + item.width });
      }
      pages.push(blocks);
      page.cleanup();
    }
    return parseWellsStatement(pages, suffix);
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

export async function readWellsPdfs(files: File[], suffix: string, balances: boolean, signal: AbortSignal) {
  if (!files.length || files.length > 26 || files.reduce((sum, f) => sum + f.size, 0) > 60_000_000)
    throw new StatementError("Choose up to 26 monthly PDFs totaling at most 60 MB.");
  if (files.some((f) => f.size > 5_000_000 || !/\.pdf$/i.test(f.name)))
    throw new StatementError("Use only monthly PDFs up to 5 MB each.");
  const periods = [];
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    try {
      periods.push(await readOne(file, suffix, signal));
    } catch (error) {
      const message =
        error instanceof StatementError
          ? error.message
          : "Use an unlocked, text-based monthly statement from Wells Fargo or a CSV export.";
      throw new StatementError("PDF " + (index + 1) + " of " + files.length + " · " + message);
    }
  }
  return combineWellsStatements(periods, balances);
}
