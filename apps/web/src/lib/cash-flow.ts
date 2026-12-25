import type { MonthReview } from "@fin/shared";

export type Grouping = "category" | "merchant";
export interface FlowNode {
  id: string;
  label: string;
  value: number;
  kind: "income" | "expense" | "savings" | "shortfall" | "group";
  category?: string;
  merchant?: string;
  credit?: boolean;
  children?: FlowNode[];
}

export function flowLink(review: MonthReview, node: Pick<FlowNode, "kind" | "category" | "merchant">) {
  const params = new URLSearchParams({ report: node.kind, start: review.start, end: review.end });
  if (node.category) params.set("category", node.category);
  if (node.merchant) params.set("merchant", node.merchant);
  return "/transactions?" + params;
}

const bySize = (a: FlowNode, b: FlowNode) => b.value - a.value;

// Keep the long tail accessible as individual rows in the detail sheet.
function compact(rows: FlowNode[], limit: number, label: string): FlowNode[] {
  if (rows.length <= limit) return rows;
  const children = rows.slice(limit - 1);
  const value = children.reduce((sum, row) => sum + Math.round(row.value * 10000), 0) / 10000;
  return [...rows.slice(0, limit - 1), { id: label, label, value, kind: "group", children }];
}

/** Use the ledger's signed totals. Net refunds supply cash, income reversals consume it,
 * and a shortfall is a balancing amount, never an invented deposit. */
export function cashFlowNodes(review: MonthReview, grouping: Grouping, expanded = false) {
  const incoming: FlowNode[] = [],
    outgoing: FlowNode[] = [];
  const { income, net } = review.current;
  function add(
    kind: "income" | "expense",
    value: number,
    label: string,
    category?: string,
    merchant?: string,
  ) {
    if (!value) return;
    const credit = value < 0;
    const side = (kind === "income") !== credit ? incoming : outgoing;
    side.push({
      id: kind + ":" + (category ?? merchant ?? "all"),
      kind,
      value: Math.abs(value),
      category,
      merchant,
      credit,
      label: credit ? (kind === "expense" ? "Refund · " : "Reversal · ") + label : label,
    });
  }

  if (review.flows) {
    for (const item of review.flows) {
      if (item.kind === "income" || grouping === "merchant")
        add(item.kind, Number(item.amount), item.name, undefined, item.name);
    }
  } else {
    add("income", Number(income), "Income");
  }
  if (grouping === "category" || !review.flows) {
    for (const c of review.categories) add("expense", Number(c.amount), c.category, c.category);
  }
  const limit = expanded ? 20 : 6;
  const sources = compact(incoming.sort(bySize), expanded ? 12 : 4, "Other inflows");
  const targets = compact(
    outgoing.sort(bySize),
    limit,
    grouping === "merchant" ? "Other merchants" : "Other spending",
  );
  if (Number(net) > 0)
    targets.unshift({ id: "savings", label: "Savings", value: Number(net), kind: "savings" });
  if (Number(net) < 0)
    sources.push({ id: "shortfall", label: "Shortfall", value: -Number(net), kind: "shortfall" });
  return { sources, targets };
}

export interface Band {
  node: FlowNode;
  center: number;
  edge: number;
  thickness: number;
}

/** Reserve enough space for independent labels, without exaggerating small flows.
 * Both sides share a dollars-to-pixels scale and meet with no gaps at the center. */
export function layoutFlow(sources: FlowNode[], targets: FlowNode[], mobile: boolean, expanded: boolean) {
  const count = Math.max(sources.length, targets.length);
  const row = mobile ? 45 : 42;
  const height = Math.max(expanded ? 460 : 300, row * count + (mobile ? 48 : 96));
  const sum = sources.reduce((total, node) => total + node.value, 0);
  const slot = (value: number, scale: number) => Math.max(row, value * scale + 12);
  const needed = (nodes: FlowNode[], scale: number) =>
    nodes.reduce((total, node) => total + slot(node.value, scale), 0);
  let low = 0,
    high = (height * 0.78) / (sum || 1);
  for (let n = 0; n < 24; n++) {
    const scale = (low + high) / 2;
    if (Math.max(needed(sources, scale), needed(targets, scale)) <= height) low = scale;
    else high = scale;
  }
  const depth = sum * low;
  const top = (height - depth) / 2;
  const place = (nodes: FlowNode[]): Band[] => {
    let cursor = (height - needed(nodes, low)) / 2;
    let center = top;
    return nodes.map((node) => {
      const thickness = node.value * low;
      const space = slot(node.value, low);
      const edge = cursor + space / 2;
      cursor += space;
      center += thickness;
      return { node, edge, center: center - thickness / 2, thickness };
    });
  };
  return { left: place(sources), right: place(targets), depth, top, height };
}
