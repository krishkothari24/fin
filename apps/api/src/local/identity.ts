// A separate tenant prevents test institutions from entering personal reports.
export const SAMPLE_ID = "0aee04bc-8249-4ca3-a186-921eda863ec2";
export const PERSONAL_ID = "5fd7f996-89dc-4b19-a62e-3d06bc725bd0";
export const SANDBOX_ID = "23407eaa-0820-48c0-9d00-b1e7ce5d3de9";
export function localPlaidUser(mode?: string) {
  return mode === "sandbox" ? SANDBOX_ID : mode === "production" ? PERSONAL_ID : undefined;
}
