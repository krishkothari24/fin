import { categoryStyle } from "@/lib/categories";

export function CategoryIcon({ category, size = 30 }: { category: string; size?: number }) {
  const { color, Icon } = categoryStyle(category);
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 place-items-center rounded-full"
      style={{
        width: size,
        height: size,
        background: color + "1c",
        color: "color-mix(in srgb, " + color + " var(--category-tint, 78%, #17272c))",
      }}
    >
      <Icon size={Math.round(size * 0.54)} strokeWidth={1.9} />
    </span>
  );
}
