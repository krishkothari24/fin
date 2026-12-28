import {useContext} from "react";
import {DeviceContext} from "@/ios/context";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiDeviceStatus, AiMode } from "@fin/shared";
import { useAuth } from "./use-auth";
import { isLocal } from "@/lib/local";
import { api } from "@/lib/api";

export const modeNames: Record<AiMode, string> = {
  local: isLocal ? "Local only" : "Built-in only",
  auto: "Automatic",
  luna: "GPT-6 Luna",
  terra: "GPT-6.1 Terra",
  sol: "GPT-6.2 Sol",
};

export function useAiDevice() {
  const { session } = useAuth();
  const phone=useContext(DeviceContext);
  const queryKey = ["device", "ai", session?.user.id];
  const personal = import.meta.env.MODE !== "ios" && isLocal && session?.user.email === "Personal" && !session.user.localTrial && session.user.localPlaid !== "sandbox";
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    enabled: personal || (!isLocal && !!session),
    retry: false,
    staleTime: 15000,
    queryFn: () => api.get<AiDeviceStatus>(isLocal ? "/local/ai" : "/advisor/routing"),
  });
  return {
    personal,
    query,
    phoneRoute: phone?.bank.route,
    questionModel: phone?.questionModel,
    status: personal || !isLocal ? query.data : undefined,
    update: (status: AiDeviceStatus) => client.setQueryData(queryKey, status),
    refresh: () => client.invalidateQueries({ queryKey }),
  };
}
