import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { AdvisorPreferences } from "@fin/shared";
import { api } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
const memoryKey = ["advisor", "memory"];
export function useMemory() {
  const client = useQueryClient();
  const { showToast } = useToast();
  const query = useQuery({
    queryKey: memoryKey,
    queryFn: () => api.get<AdvisorPreferences>("/advisor/memory"),
  });
  const save = useMutation({
    mutationFn: (value: AdvisorPreferences) => api.put<AdvisorPreferences>("/advisor/memory", value),
    onSuccess: (value) => {
      client.setQueryData(memoryKey, value);
      showToast("Memory saved");
    },
  });
  return { query, save };
}
