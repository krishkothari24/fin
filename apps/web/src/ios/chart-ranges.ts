const presets = [
  { days: 30, short: "1M", label: "1 month" },
  { days: 90, short: "3M", label: "3 months" },
  { days: 183, short: "6M", label: "6 months" },
  { days: 365, short: "1Y", label: "1 year" },
];

// Keep a custom date range from a Mac backup available in both selectors.
export function chartRanges(days: number) {
  if (presets.some((option) => option.days === days)) return presets;
  return [...presets, { days, short: days + "D", label: days + " days" }].sort((a, b) => a.days - b.days);
}
