import { Buffer } from "node:buffer";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function seal(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${enc.toString("base64")}`;
}

export function open(key: Buffer, payload: string): string {
  const [ivB64, tagB64, dataB64, extra] = payload.split(".");
  if (extra !== undefined) throw new Error("Malformed ciphertext");
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed ciphertext");
  }
  const [iv, tag, data] = [ivB64, tagB64, dataB64].map((s) => Buffer.from(s, "base64"));
  if (
    iv.length !== 12 ||
    tag.length !== 16 ||
    !data.length ||
    [iv, tag, data].map((b) => b.toString("base64")).join(".") !== payload
  )
    throw new Error("Malformed ciphertext");
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
