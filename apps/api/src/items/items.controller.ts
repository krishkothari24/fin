import { Throttle } from "@nestjs/throttler";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";
import { IsIn } from "class-validator";
import { LocalSessions } from "../local/local-session";
import { CurrentUser } from "../auth/current-user.decorator";
import { SkipUserContext } from "../auth/skip-user-context.decorator";
import { AuthUser } from "../auth/supabase-jwt.guard";
import { ItemsService } from "./items.service";

class SyncAllRequest {
  @IsIn(["unlock", "manual"]) trigger!: "unlock" | "manual";
}

/**
 * Managing already-connected institutions (Items) for the signed-in user.
 * @SkipUserContext: these call Plaid (or run PrismaOwnerService-backed
 * ItemsService), so they're exempt from the per-request RLS transaction — see
 * ItemsService's doc comment.
 */
@SkipUserContext()
@Controller("items")
export class ItemsController {
  constructor(
    private readonly items: ItemsService,
    private readonly sessions: LocalSessions,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.items.listItems(user.id);
  }

  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @Post("sync-all")
  @HttpCode(202)
  syncAll(@CurrentUser() user: AuthUser, @Body() body: SyncAllRequest) {
    if (user.localTrial !== "guided" || user.localPlaid !== "production") throw new NotFoundException();
    return this.items.syncAll(this.sessions.trialLease(user), body.trigger);
  }

  /** Link update-mode token to fix an item stuck in login_required. */
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @Post(":id/reauth-token")
  reauth(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.items.createReauthLinkToken(user.id, id);
  }

  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @Post(":id/reauth-complete")
  complete(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.items.refreshBalances(user.id, id, true);
  }

  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @Post(":id/refresh")
  refresh(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.items.refreshBalances(user.id, id);
  }

  @Delete(":id")
  remove(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.items.removeItem(user.id, id);
  }
}
