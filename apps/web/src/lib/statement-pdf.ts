export type StatementText = {
  x: number;
  right: number;
  y: number;
  text: string;
};
export type Line = { y: number; cells: StatementText[] };
export class StatementError extends Error {}

export function linesOf(items: StatementText[]) {
  const lines: Line[] = [];
  for (const cell of items.slice().sort((a, b) => a.y - b.y || a.x - b.x)) {
    const prev = lines.at(-1);
    if (prev && Math.abs(prev.y - cell.y) <= 2) prev.cells.push(cell);
    else lines.push({ y: cell.y, cells: [cell] });
  }
  for (const line of lines) line.cells.sort((a, b) => a.x - b.x);
  return lines;
}
export function column(line: Line, left: number, right: number) {
  return line.cells
    .filter((c) => c.x >= left && c.x < right)
    .map((c) => c.text)
    .join(" ")
    .trim();
}
// Keep the browser preview and the offline import on identical text-only
// settings and geometry limits. Neither passes PDF.js a URL.
export const statementPdfOptions = {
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
};

export async function statementTextPages(doc: import("pdfjs-dist").PDFDocumentProxy) {
  if (doc.numPages > 40) throw new StatementError("Choose a monthly statement of up to 40 pages.");
  const pages: StatementText[][] = [];
  let chars = 0,
    pieces = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const view = page.getViewport({ scale: 1 });
    if (view.rotation || Math.abs(view.width - 612) > 2 || Math.abs(view.height - 792) > 2)
      throw new StatementError("Choose an original, unrotated US Letter statement.");
    const { items } = await page.getTextContent();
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
  return pages;
}
