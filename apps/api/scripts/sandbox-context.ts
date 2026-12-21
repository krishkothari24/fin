import type { INestApplicationContext } from "@nestjs/common";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { randomUUID } from "node:crypto";
import { AppModule } from "../src/app.module";
import { ItemsService } from "../src/items/items.service";
import { PrismaOwnerService } from "../src/prisma/prisma-owner.service";
import { PrismaService } from "../src/prisma/prisma.service";

// Real Sandbox checks run only on a staging database. Keep provider calls out
// of database transactions, just as the HTTP request interceptor does.
export async function startSandbox() {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.FIN_LOCAL_DIR ||
    process.env.PLAID_ENV !== "sandbox"
  )
    throw new Error("Sandbox check requires PLAID_ENV=sandbox and a dedicated staging database.");
  for (const field of ["DATABASE_URL", "DIRECT_URL", "PLAID_CLIENT_ID", "PLAID_SECRET", "ENCRYPTION_KEY"]) {
    if (!process.env[field]?.trim()) throw new Error("Sandbox check requires " + field + ".");
  }
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["error", "warn"],
    abortOnError: false,
  });
  return sandboxSession(app);
}

export async function sandboxSession(app: INestApplicationContext) {
  const runtime = app.get(PrismaService);
  const prisma = app.get(PrismaOwnerService);
  const userId = randomUUID();
  const otherUserId = randomUUID();
  try {
    if (!(await runtime.isRuntimeIsolated()))
      throw new Error("Sandbox check requires isolated database roles.");
  } catch (error) {
    await app.close();
    throw error;
  }
  const asUser = <T>(id: string, operation: () => Promise<T>) => runtime.withUserContext(id, operation);
  async function close() {
    try {
      const ids = [userId, otherUserId];
      const items = app.get(ItemsService);
      const leftovers = await prisma.plaidItem.findMany({
        where: { userId: { in: ids } },
        select: { id: true, userId: true },
      });
      for (const item of leftovers) await items.removeItem(item.userId, item.id);
      await prisma.profile.deleteMany({ where: { id: { in: ids } } });
    } finally {
      await app.close();
    }
  }
  return { app, userId, otherUserId, prisma, asUser, close };
}

// SDK exceptions may contain request headers. Never print the error object.
export function sandboxFailure(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  console.error(
    /^(ASSERTION FAILED:|Sandbox check requires )/.test(message)
      ? message
      : "Sandbox check failed. Verify staging roles, migrations, Sandbox keys and product access.",
  );
  process.exitCode = 1;
}
