import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { createHash, timingSafeEqual } from "crypto";
import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import { JWKPublicKey } from "plaid";
import { PlaidService } from "../plaid/plaid.service";

/**
 * Verifies Plaid webhook authenticity. Plaid signs every webhook with an ES256
 * JWT in the `Plaid-Verification` header. A webhook is trusted only if:
 *   1. the JWT is ES256-signed by the key Plaid names (its `kid`),
 *   2. the token is fresh (issued within the last 5 minutes — replay defense),
 *   3. sha256(raw request body) equals the JWT's `request_body_sha256` claim.
 *
 * Computing (3) is why the webhook route needs the *raw* body, not the parsed JSON.
 */
@Injectable()
export class WebhookVerificationService {
  private readonly logger = new Logger(WebhookVerificationService.name);
  private readonly keyCache = new Map<string, { key: JWKPublicKey; validUntil: number }>();

  constructor(private readonly plaid: PlaidService) {}

  async verify(verificationHeader: string | undefined, rawBody: Buffer): Promise<boolean> {
    if (!verificationHeader) return false;

    let kid: string;
    try {
      const header = decodeProtectedHeader(verificationHeader);
      if (
        header.alg !== "ES256" ||
        typeof header.kid !== "string" ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(header.kid)
      )
        return false;
      kid = header.kid;
    } catch {
      return false;
    }

    const jwk = await this.getKey(kid);
    if (!jwk) return false;

    try {
      const key = await importJWK({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, "ES256");
      const { payload } = await jwtVerify(verificationHeader, key, {
        algorithms: ["ES256"],
        maxTokenAge: "5 min",
      });
      const claimed = (payload as Record<string, unknown>)["request_body_sha256"];
      if (typeof claimed !== "string") return false;
      const actual = createHash("sha256").update(rawBody).digest("hex");
      return safeEqual(claimed, actual);
    } catch {
      this.logger.warn("Webhook signature or freshness check failed.");
      return false;
    }
  }

  private async getKey(kid: string): Promise<JWKPublicKey | null> {
    const cached = this.keyCache.get(kid);
    if (cached && cached.validUntil > Date.now()) return cached.key;
    this.keyCache.delete(kid);
    try {
      const key = await this.plaid.getWebhookVerificationKey(kid);
      const expiry = key.expired_at == null ? Infinity : key.expired_at * 1000;
      if (
        key.alg !== "ES256" ||
        key.kid !== kid ||
        key.kty !== "EC" ||
        key.crv !== "P-256" ||
        key.use !== "sig" ||
        !(expiry > Date.now())
      )
        return null;
      // Periodically re-check revocation and bound memory across key rotations.
      if (this.keyCache.size >= 32) this.keyCache.clear();
      this.keyCache.set(kid, { key, validUntil: Math.min(expiry, Date.now() + 5 * 60000) });
      return key;
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 400 || status === 404) return null;
      // A service outage must be retryable, not acknowledged as processed.
      throw new ServiceUnavailableException("Could not verify webhook signing key.");
    }
  }
}

/** Constant-time string compare (both are hex digests of equal length when valid). */
function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
