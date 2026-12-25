import { BriefcaseBusiness, CircleEllipsis, PiggyBank, Receipt, Store, Wallet } from "lucide-react";
import { categoryStyle } from "@/lib/categories";
import type { FlowNode } from "@/lib/cash-flow";
export const teal = "#12a48d";
const colors = ["#5989e9", "#9873db", "#f0914b", "#d96d9d", "#4ba9bc", "#e0a530"];
export function nodeStyle(node: FlowNode, index = 0) {
  if (node.kind === "shortfall") return { color: "#df654d", Icon: Wallet };
  if (node.kind === "savings") return { color: "#16ab76", Icon: PiggyBank };
  if (node.kind === "group") return { color: "#8797ab", Icon: CircleEllipsis };
  if (node.credit) return { color: "#ba7943", Icon: Receipt };
  if (node.kind === "income") return { color: "#159ab6", Icon: BriefcaseBusiness };
  if (node.category) return categoryStyle(node.category);
  return { color: colors[index % colors.length], Icon: Store };
}

export function nodeLabel(node: FlowNode) {
  if (!node.category) return node.label;
  return (node.credit ? "Refund · " : "") + categoryStyle(node.category).label;
}
