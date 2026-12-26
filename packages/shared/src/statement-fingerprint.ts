import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

export function statementFingerprint(value: string) {
  return bytesToHex(sha256(new TextEncoder().encode(value)));
}
