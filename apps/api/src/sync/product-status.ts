import type { ProductSync, ProductSyncState, SyncProduct } from "@fin/shared";
import { PrismaOwnerService } from "../prisma/prisma-owner.service";

const products: SyncProduct[] = ["transactions", "investments", "liabilities", "recurring"];
const states: ProductSyncState[] = ["syncing", "waiting", "partial", "current", "unavailable", "error"];
const delays = [5, 30, 120, 300];

// Retry only requests where the institution has explicitly indicated that
// more data is being prepared. These are cached product reads, never a paid
// request to force the bank to update its data.
export function resultStatus(result: object, attempt: number): { state: ProductSyncState; delay?: number } {
  const skipped = "skipped" in result ? result.skipped : undefined;
  if (skipped === "PRODUCT_NOT_READY" || ("pending" in result && result.pending)) {
    const delay = delays[attempt];
    return delay ? { state: "waiting", delay } : { state: "partial" };
  }
  return { state: skipped && skipped !== "superseded" ? "unavailable" : "current" };
}

// The marker lets a newer refresh supersede delayed polls and older reports.
// jsonb_set updates one product without losing other concurrent completions.
export async function writeProgress(
  db: PrismaOwnerService,
  itemId: string,
  product: SyncProduct,
  state: ProductSyncState,
  marker: string,
  expected?: string,
) {
  const value = JSON.stringify({ state, marker, checkedAt: new Date().toISOString() });
  return db.$executeRaw`
    UPDATE plaid_items
       SET sync_progress=jsonb_set(sync_progress,ARRAY[${product}::text],${value}::jsonb,true)
     WHERE id=${itemId}::uuid AND source='plaid'
       AND (${expected ?? null}::text IS NULL OR sync_progress -> ${product}::text ->> 'marker'=${expected ?? null}::text)
  `;
}

export function publicProgress(input: unknown, now = Date.now()): ProductSync[] {
  if (!input || typeof input !== "object") return [];
  return products.flatMap((product) => {
    const entry = (input as Record<string, ProductSync>)[product];
    if (
      !entry ||
      !states.includes(entry.state) ||
      typeof entry.checkedAt !== "string" ||
      !Number.isFinite(Date.parse(entry.checkedAt))
    )
      return [];
    const stale =
      (entry.state === "waiting" || entry.state === "syncing") &&
      now - Date.parse(entry.checkedAt) > 20 * 60000;
    return [
      { product, checkedAt: new Date(entry.checkedAt).toISOString(), state: stale ? "partial" : entry.state },
    ];
  });
}
