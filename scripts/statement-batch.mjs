// Read only the files named on the command line. All PDF parsing finishes
// in a disposable worker before the user's encrypted workspace is mounted.
import { constants, openSync, fstatSync, readSync, closeSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

function ensure(ok) {
  if (!ok) throw Error("Invalid statement batch.");
}

async function extract(paths, capitalOne) {
  const web = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const { getDocument } = await import(pathToFileURL(web.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href);
  const { combineWellsStatements, parseAllWellsStatements } =
    await import("../apps/web/src/lib/wells-statement.ts");
  const { statementTextPages, statementPdfOptions } = await import("../apps/web/src/lib/statement-pdf.ts");
  const card = capitalOne ? await import("../apps/web/src/lib/capital-one.ts") : null;
  const cycles = [];
  let exportText;
  let total = 0;
  const accounts = new Map();
  for (const [index, path] of paths.entries()) {
    parentPort.postMessage({ reading: index + 1 });
    const isCsv = !!card && /\.csv$/i.test(path);
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let data;
    try {
      const file = fstatSync(fd);
      if (!isCsv) total += file.size;
      ensure(file.isFile() && file.size > 5 && file.size <= 5_000_000 && total <= 60_000_000);
      data = new Uint8Array(file.size);
      ensure(readSync(fd, data) === file.size);
      if (isCsv) {
        ensure(file.size <= 1_500_000 && exportText === undefined);
        exportText = new TextDecoder("utf-8", { fatal: true }).decode(data);
        continue;
      }
      ensure(new TextDecoder().decode(data.subarray(0, 5)) === "%PDF-");
    } finally {
      closeSync(fd);
    }
    const task = getDocument({ ...statementPdfOptions, data });
    try {
      const pages = await statementTextPages(await task.promise);
      if (card) {
        cycles.push(card.parseCapitalOneStatement(pages, cycles[0]?.suffix));
        continue;
      }
      const sections = parseAllWellsStatements(pages);
      ensure(sections.length <= 12);
      for (const section of sections) {
        const periods = accounts.get(section.account) ?? [];
        periods.push(section);
        accounts.set(section.account, periods);
      }
    } finally {
      await task.destroy();
    }
  }
  if (card) {
    const { csv, count, suffix, pdf } = card.combineCapitalOne(cycles, exportText);
    return [
      {
        csv,
        count,
        suffix,
        subtype: "credit card",
        periods: pdf.cardStatements.map(({ start, end, entries }) => ({ start, end, entries })),
        closes: pdf.cardStatements.map(({ start, end, opening, closing }) => ({
          start,
          end,
          opening,
          closing,
        })),
        gaps: pdf.gaps,
        sourceCounts: pdf.sourceCounts,
      },
    ];
  }
  ensure(accounts.size > 0 && accounts.size <= 12);
  const batch = [];
  for (const periods of accounts.values()) {
    const { csv, count, suffix, pdf } = combineWellsStatements(periods, false);
    ensure(!batch.some((entry) => entry.suffix === suffix));
    const subtype = periods[0].subtype;
    ensure(subtype && periods.every((p) => p.subtype === subtype));
    // Full account numbers were needed to group the originals. Discard
    // them before leaving this worker, along with all unselected PDF text.
    const closes = periods
      .map(({ start, end, opening, closing }) => ({ start, end, opening, closing }))
      .sort((a, b) => a.start.localeCompare(b.start));
    batch.push({ csv, count, suffix, subtype, periods: pdf.periods, closes, gaps: pdf.gaps });
  }
  return batch;
}

if (!isMainThread && parentPort && workerData?.statementFiles) {
  try {
    parentPort.postMessage({ batch: await extract(workerData.statementFiles, workerData.capitalOne) });
  } catch {
    parentPort.postMessage({ failed: true });
  }
}

export async function readWellsBatch(files) {
  if (!files.length || files.length > 26 || files.some((f) => !/\.pdf$/i.test(f) || f.startsWith("-")))
    throw Error("Choose 1–26 original Wells Fargo statement PDFs.");
  return readBatch(files, false);
}

export async function readCapitalOneBatch(files) {
  const pdfs = files.filter((f) => /\.pdf$/i.test(f));
  const csv = files.filter((f) => /\.csv$/i.test(f));
  if (
    !pdfs.length ||
    pdfs.length > 26 ||
    csv.length > 1 ||
    pdfs.length + csv.length !== files.length ||
    files.some((f) => f.startsWith("-"))
  )
    throw Error("Choose 1–26 original Capital One card PDFs and at most one transaction CSV.");
  return readBatch(files, true);
}

async function readBatch(files, capitalOne) {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { statementFiles: files, capitalOne },
    env: {},
    stdout: true,
    stderr: true,
    execArgv: ["--experimental-strip-types", "--disable-warning=ExperimentalWarning"],
    resourceLimits: { maxOldGenerationSizeMb: 320 },
  });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      let reading = 1;
      const stop = () =>
        reject(
          Error(
            "Could not verify statement " +
              reading +
              " of " +
              files.length +
              ". Check the layout, totals, duplicate periods and matching accounts. No database was opened.",
          ),
        );
      const reset = () => {
        clearTimeout(timer);
        timer = setTimeout(stop, 15000);
      };
      reset();
      worker.on("message", (msg) => {
        if (msg.reading) {
          reading = msg.reading;
          reset();
        } else if (msg.batch) resolve(msg.batch);
        else stop();
      });
      worker.once("error", stop);
      worker.once("exit", stop);
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

export function describeStatementBatch(batch) {
  return batch.map(({ count, subtype, periods, gaps, sourceCounts }) => ({
    subtype,
    statements: periods.length,
    start: periods[0].start,
    end: periods.at(-1).end,
    transactions: count,
    ...sourceCounts,
    gaps,
  }));
}

export function statementArguments(args) {
  const flags = new Set();
  let receipt;
  while (args[0]?.startsWith("--")) {
    const flag = args.shift();
    if (flags.has(flag) || !["--check", "--apply", "--fill-closes", "--receipt"].includes(flag))
      throw Error("Unsupported statement option.");
    flags.add(flag);
    if (flag === "--receipt") {
      receipt = args.shift();
      if (!receipt?.startsWith("/") || !receipt.endsWith(".json"))
        throw Error("Use an absolute path for the optional counts receipt.");
    }
  }
  const apply = flags.has("--apply");
  const fillCloses = flags.has("--fill-closes");
  const check = flags.has("--check");
  if ((check && (apply || receipt)) || (fillCloses && !apply))
    throw Error("Use --check on its own, or --apply with optional --fill-closes.");
  return { options: { apply, fillCloses }, check, receipt, files: args };
}
