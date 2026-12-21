import { SetMetadata } from "@nestjs/common";

export const SKIP_USER_CONTEXT_KEY = "skipUserContext";

/**
 * Skip the per-request transaction for routes handling local credentials,
 * recovery or provider I/O. These still require authentication unless public.
 * Provider operations must verify ownership explicitly. Database-only user
 * requests should use the normal user-scoped transaction.
 */
export const SkipUserContext = () => SetMetadata(SKIP_USER_CONTEXT_KEY, true);
