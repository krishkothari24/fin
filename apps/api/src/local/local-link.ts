import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  OnModuleDestroy,
  Post,
  Param,
  ParseUUIDPipe,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ConfigService } from "@nestjs/config";
import { IsIn, IsOptional, IsUUID } from "class-validator";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { SkipUserContext } from "../auth/skip-user-context.decorator";
import { ItemsService } from "../items/items.service";
import { LocalSessions } from "./local-session";
import { linkPage } from "./link-page";
import { reviewLabel, validTrialId, type TrialHandoff } from "./plaid-trial";
import { localPlaidUser } from "./identity";
import { trialLinkKinds, investmentLink, type TrialLinkKind } from "@fin/shared";

class BeginLink {
  @IsIn([...trialLinkKinds, "update", "manage"]) kind!: TrialLinkKind | "update" | "manage";
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsUUID() removeAccountId?: string;
}
type Connection = {
  id: string;
  owner: string;
  server: Server;
  expires: number;
  timeout: NodeJS.Timeout;
  status: "ready" | "open" | "success" | "review" | "canceled" | "error";
  itemId?: string;
  publicToken?: string;
  trial?: TrialHandoff;
};

// A single active tab per workspace. The short-lived ticket in the fragment
// can hand off one result, but cannot perform an exchange or access Fin data.
// Only the original, still-unlocked session can commit the connection.
@Controller("local/link")
@SkipUserContext()
export class LocalLinkController implements OnModuleDestroy {
  private link?: Connection;
  private busy = false;
  private readonly unsubscribe: () => void;
  constructor(
    private readonly sessions: LocalSessions,
    private readonly items: ItemsService,
    private readonly config: ConfigService,
  ) {
    this.unsubscribe = sessions.onRevoke((token) => {
      if (this.link?.owner === token) this.clear(this.link);
    });
  }

  private requireOwner(owner: string) {
    if (!this.config.get("FIN_LOCAL_PLAID")) throw new NotFoundException();
    const user = this.sessions.resolve(owner);
    if (!user.localPlaid || user.id !== localPlaidUser(user.localPlaid)) throw new NotFoundException();
    return { id: user.id, mode: user.localPlaid };
  }
  private current(id: string, owner: string) {
    const link = this.link;
    if (!link || link.owner !== owner || link.id !== id || Date.now() >= link.expires)
      throw new NotFoundException("Connection expired. Try again from Accounts.");
    this.requireOwner(owner);
    return link;
  }
  private clear(link?: Connection) {
    if (!link || this.link !== link) return;
    this.link = undefined;
    clearTimeout(link.timeout);
    link.server.close();
    link.server.closeAllConnections();
  }
  onModuleDestroy() {
    this.unsubscribe();
    this.clear(this.link);
  }

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async begin(@Headers("authorization") header: string, @Body() body: BeginLink) {
    const owner = header.slice(7);
    const { id: userId, mode } = this.requireOwner(owner);
    const manage = body.kind === "manage";
    if ((body.kind === "update" || manage) !== !!body.itemId || (body.removeAccountId && !manage))
      throw new BadRequestException("Check the connection to update.");
    const kind = body.kind === "update" || body.kind === "manage" ? undefined : body.kind;
    if (manage && !this.config.get("FIN_LOCAL_TRIAL")) throw new NotFoundException();
    if (this.busy) throw new ConflictException("A connection is already being processed.");
    this.busy = true;
    try {
      if (this.link) {
        try {
          this.requireOwner(this.link.owner);
        } catch {
          this.clear(this.link);
        }
        if (
          this.link &&
          (this.link.owner !== owner ||
            this.link.status === "success" ||
            this.link.status === "review" ||
            (this.config.get("FIN_LOCAL_TRIAL") && this.link.status === "open"))
        )
          throw new ConflictException("Finish the connection in the original tab first.");
        this.clear(this.link);
      }
      const selection =
        manage && body.itemId
          ? await this.items.createSelectionLinkToken(userId, body.itemId, body.removeAccountId)
          : undefined;
      const trialKind = this.config.get("FIN_LOCAL_TRIAL") ? (selection?.kind ?? kind) : undefined;
      const { linkToken, expiration } =
        selection ??
        (body.itemId
          ? await this.items.createReauthLinkToken(userId, body.itemId)
          : await this.items.createLinkToken(userId, !!kind && investmentLink(kind), trialKind));
      this.requireOwner(owner);
      const expires = Math.min(Date.parse(expiration), Date.now() + 20 * 60000);
      if (!linkToken || !Number.isFinite(expires) || expires <= Date.now())
        throw new ServiceUnavailableException("Plaid session unavailable.");
      const id = randomUUID();
      const ticket = randomBytes(32).toString("hex");
      let host: string;
      const server = createServer({ requestTimeout: 10000, headersTimeout: 8000 }, async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("X-Frame-Options", "DENY");
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        const reject = () => {
          res.writeHead(403);
          res.end();
        };
        try {
          if (req.headers.host !== host || !host) return reject();
          const link = this.current(id, owner);
          if (req.method === "GET" && req.url === "/") return linkPage(res, mode, !!trialKind, manage);
          if (
            req.method !== "POST" ||
            req.headers.origin !== "http://" + host ||
            req.headers["x-fin-ticket"] !== ticket ||
            req.headers["content-type"] !== "application/json"
          )
            return reject();
          const size = Number(req.headers["content-length"]);
          // Bound the handoff by bytes, without truncating the selection.
          const maxBytes = trialKind && req.url === "/result" ? 512 * 1024 : 2048;
          if (!Number.isSafeInteger(size) || size < 2 || size > maxBytes) return reject();
          let raw = "";
          req.setEncoding("utf8");
          for await (const part of req) {
            raw += part;
            if (raw.length > maxBytes) return reject();
          }
          this.current(id, owner);
          if (req.url === "/session" && link.status === "ready") {
            link.status = "open";
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ linkToken }));
            return;
          }
          if (req.url !== "/result" || link.status !== "open") return reject();
          const { status, publicToken, selectedAccountIds, institutionId, pickerShown, labels } =
            JSON.parse(raw);
          if (!["success", "canceled", "error"].includes(status)) return reject();
          if (status === "success" && !link.itemId) {
            if (
              typeof publicToken !== "string" ||
              !publicToken.startsWith("public-" + mode + "-") ||
              publicToken.length > 512
            )
              return reject();
            link.publicToken = publicToken;
          }
          if (status === "success" && link.trial) {
            if (validTrialId(institutionId)) link.trial.institutionId = institutionId;
            if (
              (institutionId == null || validTrialId(institutionId)) &&
              Array.isArray(selectedAccountIds) &&
              selectedAccountIds.every(validTrialId)
            ) {
              link.trial.accountIds = selectedAccountIds;
              link.trial.pickerShown = pickerShown === true;
              if (!link.trial.pickerShown && (manage || selectedAccountIds.length > 1)) {
                link.trial.reviewLabels = selectedAccountIds.map((_: string, i: number) =>
                  reviewLabel(Array.isArray(labels) ? labels[i] : null, i),
                );
              }
            }
          }
          link.status = status;
          res.writeHead(204);
          res.end();
          server.close();
        } catch {
          reject();
        }
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      try {
        this.requireOwner(owner);
      } catch (error) {
        server.close();
        throw error;
      }
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        throw new ServiceUnavailableException();
      }
      host = "127.0.0.1:" + address.port;
      const link: Connection = {
        id,
        owner,
        server,
        expires,
        itemId: body.itemId,
        trial: trialKind
          ? {
              kind: trialKind,
              removeAccountId: body.removeAccountId,
              linkToken,
              assertActive: () => {
                this.current(id, owner);
              },
            }
          : undefined,
        status: "ready",
        timeout: setTimeout(() => this.clear(link), expires - Date.now()).unref(),
      };
      this.link = link;
      return { id, url: "http://" + host + "/#" + ticket, expires };
    } finally {
      this.busy = false;
    }
  }

  @Get(":id")
  status(@Headers("authorization") header: string, @Param("id", ParseUUIDPipe) id: string) {
    return { status: this.current(id, header.slice(7)).status };
  }

  @Post(":id/finish")
  finish(@Headers("authorization") header: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.complete(id, header.slice(7), false);
  }

  @Post(":id/confirm")
  confirm(@Headers("authorization") header: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.complete(id, header.slice(7), true);
  }

  private async complete(id: string, owner: string, confirm: boolean) {
    const link = this.current(id, owner);
    const { id: userId } = this.requireOwner(owner);
    if (link.status !== (confirm ? "review" : "success") || this.busy)
      throw new ConflictException("Complete the Plaid flow first.");
    this.busy = true;
    let pending = false;
    try {
      if (link.itemId && !link.trial) return await this.items.refreshBalances(userId, link.itemId, true);
      if (!link.itemId && !link.publicToken) throw new BadRequestException("Missing Plaid result.");
      if (link.trial) link.trial.confirmed = confirm;
      const result =
        link.itemId && link.trial
          ? await this.items.updateSelection(userId, link.itemId, link.trial)
          : await this.items.exchangeAndStore(userId, link.publicToken!, link.trial);
      if ("reviewAccounts" in result && result.reviewAccounts) {
        this.current(id, owner);
        link.status = "review";
        pending = true;
      }
      return result;
    } finally {
      if (!pending) this.clear(link);
      this.busy = false;
    }
  }

  @Delete(":id")
  @HttpCode(204)
  cancel(@Headers("authorization") header: string, @Param("id", ParseUUIDPipe) id: string) {
    this.clear(this.current(id, header.slice(7)));
  }
}
