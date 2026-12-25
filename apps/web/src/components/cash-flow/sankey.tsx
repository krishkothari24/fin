import { useId, useLayoutEffect, useRef, useState } from "react";
import { nodeStyle, nodeLabel, teal } from "./style";
import { cashFlowNodes, layoutFlow, type Band, type FlowNode, type Grouping } from "@/lib/cash-flow";
import { money } from "@/lib/format";
import type { MonthReview } from "@fin/shared";
import { cn } from "@/lib/utils";

function ribbon(x1: number, y1: number, x2: number, y2: number, thickness: number) {
  const r = thickness / 2;
  const bend = (x2 - x1) * 0.51;
  return [
    "M",
    x1,
    y1 - r,
    "C",
    x1 + bend,
    y1 - r,
    x2 - bend,
    y2 - r,
    x2,
    y2 - r,
    "V",
    y2 + r,
    "C",
    x2 - bend,
    y2 + r,
    x1 + bend,
    y1 + r,
    x1,
    y1 + r,
    "Z",
  ].join(" ");
}

interface Props {
  review: MonthReview;
  grouping: Grouping;
  expanded: boolean;
  onSelect: (node: FlowNode) => void;
}

export function Sankey({ review, grouping, expanded, onSelect }: Props) {
  const id = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<FlowNode>();
  useLayoutEffect(() => {
    const el = frame.current!;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  const mobile = width < 660;
  const { sources, targets } = cashFlowNodes(review, grouping, expanded);
  const { left, right, depth, top, height } = layoutFlow(sources, targets, mobile, expanded);
  const leftWidth = mobile ? 0 : Math.min(202, Math.max(168, width * 0.18));
  const rightWidth = mobile
    ? Math.min(204, Math.max(148, width * 0.49))
    : width < 840
      ? 185
      : Math.min(310, Math.max(246, width * 0.265));
  const stack = mobile || width < 840;
  const graphWidth = Math.max(0, width - leftWidth - rightWidth);
  const bar = mobile ? 6 : 10;
  const centerX = mobile ? 0 : Math.round((graphWidth - bar) * 0.32);
  const total = sources.reduce((sum, n) => sum + n.value, 0);
  const share = (value: number) => {
    const pct = (value / total) * 100;
    return (pct < 0.1 ? "<0.1" : Number(pct.toFixed(1))) + "%";
  };
  const highlight = (node: FlowNode) => ({
    onMouseEnter: () => setActive(node),
    onMouseLeave: () => setActive(undefined),
    onClick: () => {
      setActive(undefined);
      onSelect(node);
    },
  });

  function draw({ node, center, edge, thickness }: Band, incoming: boolean, index: number) {
    const { color } = nodeStyle(node, index);
    const gradient = id + (incoming ? "in" : "out") + index;
    const dim =
      active && active.id !== node.id && (incoming ? left : right).some((b) => b.node.id === active.id);
    const selected = active?.id === node.id;
    const edgeX = incoming ? 0 : graphWidth - bar;
    return (
      <g
        key={node.id}
        {...highlight(node)}
        className="cursor-pointer transition-opacity"
        opacity={dim ? 0.27 : 1}
      >
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={incoming ? color : teal} stopOpacity={selected ? 0.54 : 0.26} />
            <stop
              offset="100%"
              stopColor={incoming ? teal : color}
              stopOpacity={selected ? 0.7 : incoming ? 0.26 : 0.48}
            />
          </linearGradient>
        </defs>
        <path
          d={ribbon(
            incoming ? bar : centerX + bar,
            incoming ? edge : center,
            incoming ? centerX : edgeX,
            incoming ? center : edge,
            thickness,
          )}
          fill={"url(#" + gradient + ")"}
        />
        <rect
          x={edgeX}
          y={edge - Math.max(2, thickness) / 2}
          width={bar}
          height={Math.max(2, thickness)}
          rx={Math.min(2.5, thickness / 2)}
          fill={color}
        />
      </g>
    );
  }

  function label({ node, edge }: Band, incoming: boolean, index: number) {
    const { color, Icon } = nodeStyle(node, index);
    const name = nodeLabel(node);
    const selected = active?.id === node.id;
    const above = mobile && incoming;
    return (
      <button
        key={node.id}
        className={cn(
          "flex items-center gap-2.5 rounded-lg text-left focus-visible:outline-offset-0",
          !above && "absolute -translate-y-1/2",
          above ? "min-h-10 w-full" : incoming ? "left-0 min-h-10 pr-3" : "right-0 min-h-10 pl-4",
          mobile && !above && "gap-1.5 pl-2.5",
          selected && "bg-surface-hover",
        )}
        style={above ? undefined : { top: edge, width: incoming ? leftWidth : rightWidth }}
        aria-label={name + ", " + money(node.value) + ", " + share(node.value) + " of total flow"}
        onFocus={() => setActive(node)}
        onBlur={() => setActive(undefined)}
        {...highlight(node)}
      >
        {(!mobile || above || width >= 309) && (
          <span
            className={cn("grid shrink-0 place-items-center rounded-full", mobile ? "size-6" : "size-[30px]")}
            style={{ background: color + "1c", color: "color-mix(in srgb, " + color + " 78%, #17272c)" }}
          >
            <Icon size={mobile ? 14 : 16} strokeWidth={1.9} />
          </span>
        )}
        <span
          className={cn(
            "min-w-0 flex-1 leading-snug",
            (above || (!incoming && !stack)) && "flex items-baseline justify-between gap-2",
          )}
        >
          <span className={cn("block truncate font-medium", mobile ? "text-[12px]" : "text-[13.5px]")}>
            {name}
          </span>
          <span
            className={cn(
              "block font-semibold tracking-[-.015em]",
              mobile ? "text-[12.5px]" : "text-[14px]",
              incoming && !mobile && "mt-0.5 text-[16px]",
            )}
          >
            {money(node.value)}
          </span>
        </span>
      </button>
    );
  }

  return (
    <div ref={frame} role="group" aria-label="Cash flow Sankey" className="min-w-0">
      {width > 0 &&
        (!left.length || !right.length ? (
          <p className="grid min-h-48 place-items-center">No net activity this month.</p>
        ) : (
          <>
            {mobile && (
              <div className="mb-2 divide-y border-b pb-1">{left.map((b, i) => label(b, true, i))}</div>
            )}
            <div className="relative" style={{ height }}>
              <svg
                className="absolute top-0"
                style={{ left: leftWidth }}
                width={graphWidth}
                height={height}
                aria-hidden
              >
                {!mobile && left.map((b, i) => draw(b, true, i))}
                {right.map((b, i) => draw(b, false, i))}
                <rect x={centerX} y={top} width={bar} height={depth} fill={teal} rx={2.5} />
              </svg>
              {!mobile && left.map((b, i) => label(b, true, i))}
              {right.map((b, i) => label(b, false, i))}
              {active && !mobile && (
                <div
                  role="tooltip"
                  className="pointer-events-none absolute top-1/2 max-w-[42%] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-[#172b30] px-4 py-3 text-white shadow-lg"
                  style={{ left: leftWidth + graphWidth / 2 }}
                >
                  <div className="truncate text-[13px]">{nodeLabel(active)}</div>
                  <strong className="font-semibold">{money(active.value)}</strong>
                  <span className="ml-2 text-xs">{share(active.value)} of total</span>
                </div>
              )}
            </div>
          </>
        ))}
    </div>
  );
}
