import { ArrowDownLeft, ArrowUpRight, Percent, Wallet } from "lucide-react";
import { Link, useMatch } from "react-router";
import { flowLink } from "@/lib/cash-flow";
import { money } from "@/lib/format";
import { useReview } from "@/lib/queries";

export function MonthlySummary({ month }: { month: string }) {
  const { data: review, isPending } = useReview(month);
  const current = review?.current;
  const inReport = useMatch("/cash-flow");
  const cards = [
    {
      name: "Income",
      Icon: ArrowDownLeft,
      style: "bg-[#e2f6ed] text-[#0c8157]",
      value: current && money(current.income),
      href: review && flowLink(review, { kind: "income" }),
    },
    {
      name: "Spending",
      Icon: ArrowUpRight,
      style: "bg-[#ffede5] text-[#c9582e]",
      value: current && money(current.outflow),
      href: "/spending?month=" + month,
    },
    {
      name: "Net cash flow",
      Icon: Wallet,
      style: "bg-[#e8f0ff] text-[#396cce]",
      value: current && money(current.net),
      href: inReport ? "#trend" : "/cash-flow?month=" + month,
    },
    {
      name: "Savings rate",
      Icon: Percent,
      style: "bg-[#f3ecff] text-[#8253be]",
      value: review?.savingsRate != null ? review.savingsRate + "%" : null,
      href: "/report?month=" + month,
    },
  ];
  return (
    <>
      <section
        aria-label="Monthly summary"
        aria-busy={isPending}
        className="mb-3 grid grid-cols-2 gap-2 sm:mb-4 sm:gap-4 md:grid-cols-4"
      >
        {cards.map(({ name, Icon, style, value, href }) => (
          <Link
            key={name}
            to={
              href === "#trend"
                ? { search: "?month=" + month, hash: href }
                : (href ?? "/cash-flow?month=" + month)
            }
            onClick={
              href === "#trend"
                ? () => {
                    const trend = document.getElementById("trend");
                    trend?.focus({ preventScroll: true });
                    trend?.scrollIntoView({ block: "start" });
                  }
                : undefined
            }
            className="panel group flex min-w-0 flex-col justify-center gap-1 px-3.5 py-2.5 hover:border-control hover:shadow-sm sm:gap-2.5 sm:px-5 sm:py-[18px]"
          >
            <span className="flex items-center gap-2 text-[12px] font-medium text-text-secondary-strong sm:text-[13.5px]">
              <span
                className={
                  "grid size-5 place-items-center rounded-full sm:size-7 max-sm:[&>svg]:size-3.5 " + style
                }
              >
                <Icon size={16} strokeWidth={2.1} />
              </span>
              {name}
            </span>
            <span className="text-[clamp(18px,4.85vw,26px)] leading-tight font-[620] tracking-[-.035em] [overflow-wrap:anywhere] md:text-[clamp(20px,2.05vw,29px)]">
              {review?.hasData && value ? value : "—"}
            </span>
          </Link>
        ))}
      </section>
      {!!review?.excludedCurrency && (
        <Link
          className="mb-4 block text-sm text-alert underline"
          to={"/transactions?report=currency&start=" + review.start + "&end=" + review.end}
        >
          {review.excludedCurrency} entries excluded for missing or non-USD currency
        </Link>
      )}
    </>
  );
}
