import { ListFilter } from "lucide-react";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { MerchantRuleDto } from "@fin/shared";
import { Modal } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { categoryLabel } from "@/lib/schemas/budget";
import { useToast } from "@/hooks/use-toast";

export function MerchantRules() {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const { showToast } = useToast();
  const path = "/transactions/merchant-rules";
  const { data, isError, isLoading, refetch } = useQuery({
    queryKey: ["merchant-rules"],
    queryFn: () => api.get<MerchantRuleDto[]>(path),
    enabled: open,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(path + "/" + id),
    onSuccess: async () => {
      await client.invalidateQueries();
      showToast("Rule removed.");
    },
  });
  return (
    <>
      <button type="button" className="btn max-sm:px-2.5" aria-label="Merchant rules" title="Merchant rules" onClick={() => setOpen(true)}>
        <ListFilter size={16} />{import.meta.env.MODE === "ios" ? "Rules" : <span className="max-sm:hidden">Merchant rules</span>}
      </button>
      {open && (
        <Modal
          open={open}
          onOpenChange={setOpen}
          title="Merchant rules"
          description="Each rule matches an exact merchant name on one account. Transaction edits and explicit split categories take priority."
        >
          <div className="grid gap-3">
            {isLoading ? (
              <p className="muted">Loading rules…</p>
            ) : isError ? (
              <button className="btn" onClick={() => refetch()}>
                Couldn’t load rules · Retry
              </button>
            ) : !data?.length ? (
              <p className="text-text-secondary-strong">
                To create a rule, open a transaction, choose a category and check “Apply to past and future
                entries” before saving.
              </p>
            ) : (
              data.map((rule) => (
                <div className="row border-b pb-3" key={rule.id}>
                  <div className="min-w-0 break-words">
                    <div className="font-medium">{rule.merchant}</div>
                    <div className="muted">
                      {rule.accountName} · {categoryLabel(rule.category)}
                    </div>
                  </div>
                  <button
                    className="text-danger"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (
                        confirm(
                          "Remove this rule? Matching entries will return to their original categories. Manual edits and splits will stay in place.",
                        )
                      )
                        remove.mutate(rule.id);
                    }}
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
            {remove.error && (
              <p className="text-danger" role="alert">
                {remove.error.message}
              </p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
