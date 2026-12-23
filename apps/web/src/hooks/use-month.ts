import { currentMonth } from "@/lib/format";
import { useSearchParams } from "react-router";

export function useMonth(defaultMonth = currentMonth()) {
  const [params, setParams] = useSearchParams();
  const input = params.get("month") ?? "";
  const month =
    /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(input) && input <= currentMonth() ? input : defaultMonth;
  function select(value: string) {
    if (!value || value > currentMonth()) return;
    setParams({ ...Object.fromEntries(params), month: value });
  }
  return { month, select };
}
