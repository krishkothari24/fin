import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import type { MonthlyStatement } from "@fin/shared";
import { api } from "@/lib/api";
import { monthName } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { TransferReviewButton } from "./transfer-review";

async function download(month: string) {
  const result = await api.get<MonthlyStatement>("/transactions/statement", { month });
  if (!result.rows) throw Error("No posted entries to download for " + monthName(month) + ".");
  if(import.meta.env.MODE==="ios"){
    const {ledger}=await import("@/ios/ledger");
    return ledger.shareFile({name:"fin-"+month+".csv",content:"\uFEFF"+result.csv});
  }
  const url = URL.createObjectURL(new Blob(["\uFEFF", result.csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "fin-" + month + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function MonthlyTools({ month }: { month: string }) {
  const { showToast } = useToast();
  const statement = useMutation({
    mutationFn: () => download(month),
    onError: (error) => showToast(error.message),
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TransferReviewButton key={month} month={month} />
      <button className="btn" aria-label={"Download " + month + " CSV"} disabled={statement.isPending} onClick={() => statement.mutate()}>
        <Download size={15} />
        {statement.isPending ? "Preparing CSV…" : "Download CSV"}
      </button>
    </div>
  );
}
