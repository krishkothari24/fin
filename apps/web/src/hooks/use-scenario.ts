import type { ContributionScenario } from "@fin/shared";
import { useOutletContext } from "react-router";

// Shared only within the current signed-in workspace. Never include
// contribution amounts or holdings in browser history or persisted storage.
export function useScenario() {
  return useOutletContext<{
    scenario: ContributionScenario;
    setScenario: (value: ContributionScenario) => void;
  }>();
}
