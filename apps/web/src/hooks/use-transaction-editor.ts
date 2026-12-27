import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TransactionDto } from "@fin/shared";
import { useAccounts } from "@/lib/queries";
import { api } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";

export function invalidateTransactionQueries(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["alerts"] });
  queryClient.invalidateQueries({ queryKey: ["transactions"] });
  for (const key of ["spending", "cash-flow", "review", "budgets", "recurring"])
    queryClient.invalidateQueries({ queryKey: [key] });
}

export function useTransactionEditor(tx: TransactionDto, onClose: () => void) {
  const [note, setNote] = useState(tx.note ?? "");
  const [tagInput, setTagInput] = useState("");
  const [tags, setTags] = useState<string[]>(tx.tags);
  const [categoryOverride, setCategoryOverride] = useState(tx.categoryOverride ?? "");
  const [useMerchantRule, setUseMerchantRule] = useState(false);
  const [splitDialogOpen, setSplitDialogOpen] = useState(false);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const { data: accounts } = useAccounts();
  const invalidSplits =
    tx.splits.length > 0 &&
    tx.splits.reduce((sum, line) => sum + Math.round(Number(line.amount) * 10000), 0) !==
      Math.round(Number(tx.amount) * 10000);
  const imported = accounts?.find((a) => a.id === tx.accountId)?.source === "import";
  const remove = useMutation({
    mutationFn: () => api.delete("/imports/" + tx.accountId + "/transactions/" + tx.id),
    onSuccess: () => {
      onClose();
      queryClient.invalidateQueries();
      showToast("Entry removed.");
    },
  });
  const saveMutation = useMutation({
    mutationFn: () =>
      api.patch(`/transactions/${tx.id}`, {
        note: note || null,
        ...(useMerchantRule || categoryOverride !== (tx.categoryOverride ?? "")
          ? { categoryOverride: categoryOverride || null, useMerchantRule }
          : {}),
        tags,
      }),
    onSuccess: () => {
      showToast(useMerchantRule ? "Merchant rule saved." : "Saved.");
      if (useMerchantRule) queryClient.invalidateQueries({ queryKey: ["merchant-rules"] });
      invalidateTransactionQueries(queryClient);
      onClose();
    },
  });

  function addTag() {
    const value = tagInput.trim();
    if (value && !tags.includes(value)) setTags([...tags, value]);
    setTagInput("");
  }

  return {
    note,
    setNote,
    tagInput,
    setTagInput,
    tags,
    setTags,
    categoryOverride,
    setCategoryOverride,
    useMerchantRule,
    setUseMerchantRule,
    splitDialogOpen,
    setSplitDialogOpen,
    accounts,
    invalidSplits,
    imported,
    remove,
    saveMutation,
    addTag,
  };
}
