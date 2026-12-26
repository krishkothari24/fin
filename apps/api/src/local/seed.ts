import { PrismaClient } from "@prisma/client";
import { seed } from "./sample";

if (
  !process.env.FIN_LOCAL_DIR ||
  process.env.NODE_ENV === "production" ||
  new URL(process.env.DIRECT_URL!).hostname !== "127.0.0.1"
)
  throw Error("Sample seed requires the isolated local database.");
const db = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
db.$transaction(seed, { timeout: 30000 }).finally(() => db.$disconnect());
