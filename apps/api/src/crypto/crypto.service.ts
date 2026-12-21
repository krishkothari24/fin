import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

/**
 * AES-256-GCM encryption for Plaid access tokens at rest.
 *
 * Ciphertext format: `iv.tag.data` (all base64). The GCM auth tag means a
 * tampered ciphertext fails to decrypt rather than returning garbage. The key
 * comes from ENCRYPTION_KEY (32 bytes, base64 — `openssl rand -base64 32`).
 */
@Injectable()
export class CryptoService {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    const raw = config.get<string>("ENCRYPTION_KEY") ?? "";
    this.key = raw ? Buffer.from(raw, "base64") : Buffer.alloc(0);
  }

  private assertKey(): void {
    if (this.key.length !== 32) {
      throw new Error("ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32).");
    }
  }

  encrypt(plaintext: string): string {
    this.assertKey();
    return seal(this.key, plaintext);
  }
  decrypt(payload: string): string {
    this.assertKey();
    return open(this.key, payload);
  }
}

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
