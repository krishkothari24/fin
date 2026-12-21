// Generic choices only. Never put a person's institution list or account IDs in the bundle.
export const trialLinkKinds = ["brokerage", "bank"] as const;
export type TrialLinkKind = (typeof trialLinkKinds)[number];
export const trialIdleMs = 10 * 60_000;
export const trialLifetimeMs = 30 * 60_000;
export function investmentLink(kind: TrialLinkKind) {
  return kind === "brokerage";
}
