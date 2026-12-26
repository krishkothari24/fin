import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { seal, open } from "./envelope";
export { seal, open };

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
