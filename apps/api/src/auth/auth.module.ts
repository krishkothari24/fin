import { Global, Module } from "@nestjs/common";
import { SupabaseJwtGuard } from "./supabase-jwt.guard";

import { LocalSessions, LocalSessionController } from "../local/local-session";
import { LocalBackupController } from "../local/local-backup";

@Global()
@Module({
  controllers: [LocalSessionController, LocalBackupController],
  providers: [SupabaseJwtGuard, LocalSessions],
  exports: [SupabaseJwtGuard, LocalSessions],
})
export class AuthModule {}
