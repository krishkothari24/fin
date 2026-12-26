import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const randomUUID = () => crypto.randomUUID();
export function createHash(algorithm: string) {
  if (algorithm !== "sha256") throw Error("Unsupported fingerprint.");
  return { update: (value: string) => ({ digest: () => bytesToHex(sha256(new TextEncoder().encode(value))) }) };
}
