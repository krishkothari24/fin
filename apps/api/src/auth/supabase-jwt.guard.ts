import { isUUID } from "class-validator";
import { LocalSessions } from "../local/local-session";
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { IS_PUBLIC_KEY } from "./public.decorator";

export interface AuthUser {
  id: string;
  email?: string;
  localPlaid?: "sandbox" | "production";
  localTrial?: "guided";
}

/**
 * Verifies the Supabase-issued user JWT (ES256, signed with Supabase's asymmetric
 * JWT signing keys) against `${SUPABASE_URL}/auth/v1/.well-known/jwks.json` on the
 * `Authorization: Bearer <token>` header and attaches `req.user`.
 *
 * Registered globally (APP_GUARD in app.module.ts) — every route requires a
 * valid JWT unless explicitly marked `@Public()`. This is deliberately
 * default-deny: a new controller that forgets an auth annotation should fail
 * closed (401), not fail open.
 */
@Injectable()
export class SupabaseJwtGuard implements CanActivate {
  // Cached per SUPABASE_URL: createRemoteJWKSet handles its own key caching/refresh.
  private jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

  constructor(
    private readonly config: ConfigService,
    private readonly reflector: Reflector,
    private readonly local: LocalSessions,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new UnauthorizedException("Missing bearer token");
    }
    if (this.config.get("FIN_LOCAL_DIR")) {
      req.user = this.local.resolve(header.slice(7));
      return true;
    }
    const supabaseUrl = this.config.get<string>("SUPABASE_URL");
    if (!supabaseUrl) {
      throw new UnauthorizedException("Auth is not configured (SUPABASE_URL)");
    }
    if (!this.jwks) {
      this.jwks = createRemoteJWKSet(new URL("/auth/v1/.well-known/jwks.json", supabaseUrl));
    }
    try {
      const { payload } = await jwtVerify(header.slice(7), this.jwks, {
        issuer: new URL("/auth/v1", supabaseUrl).href,
        audience: "authenticated",
        algorithms: ["ES256", "RS256"],
        requiredClaims: ["sub", "exp"],
      });
      if (!payload.sub || !isUUID(payload.sub)) throw new Error("Invalid subject");
      const invited = (this.config.get<string>("FIN_MEMBER_IDS") ?? "").split(",").map((id) => id.trim());
      if (payload.aal !== "aal2" || payload.role !== "authenticated" || !invited.includes(payload.sub))
        throw new Error("Member verification required");
      req.user = { id: payload.sub, email: payload.email as string | undefined };
      return true;
    } catch {
      throw new UnauthorizedException("Invalid or expired token");
    }
  }
}
