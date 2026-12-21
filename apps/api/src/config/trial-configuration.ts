import { z } from "zod";
import { validateEnv, type Env } from "./env.validation";

const credential = z.string().regex(/^[A-Za-z0-9_-]{12,256}$/);
const payload = z
  .object({
    PLAID_CLIENT_ID: credential,
    PLAID_SECRET: credential,
    PLAID_ENV: z.literal("production"),
    FIN_TRIAL_CODE_HASH: z.string().regex(/^[a-f0-9]{64}$/),
    DATABASE_URL: z.string(),
    DIRECT_URL: z.string(),
    ENCRYPTION_KEY: z.string(),
  })
  .strict();

type TrialConfig = Env & { FIN_AI: "off" };
let pending: TrialConfig | undefined;

// ConfigModule's validate hook writes validated values back into process.env.
// Use a private config factory for the trial and never rely on inherited keys.
export function prepareTrialConfiguration(input: unknown) {
  const values = payload.safeParse(input);
  if (
    pending ||
    process.env.FIN_LOCAL_TRIAL !== "guided" ||
    !values.success ||
    values.data.PLAID_CLIENT_ID === values.data.PLAID_SECRET ||
    Object.keys(payload.shape).some((key) => process.env[key] !== undefined)
  ) {
    throw Error("Invalid private launcher configuration.");
  }
  pending = { ...validateEnv({ ...process.env, ...values.data }), FIN_AI: "off" };
}

export function takeTrialConfiguration() {
  const config = pending;
  pending = undefined;
  if (!config) throw Error("Start the private trial through its launcher.");
  return config;
}
