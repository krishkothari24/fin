import { z } from "zod";

// Each account-filtered Plaid stream owns its cursor. Keep the original
// scalar format for one account and for unfiltered, non-trial Items. For
// groups use the local account UUID so database ordering cannot mix streams.
const cursorDocument = z
  .object({
    version: z.literal(1),
    cursors: z.record(z.string(), z.string().nullable()),
  })
  .strict();

export function groupedCursors(raw: string | null, accounts: { id: string }[]) {
  if (raw === null)
    return Object.fromEntries(accounts.map((a) => [a.id, null])) as Record<string, string | null>;
  const { cursors } = cursorDocument.parse(JSON.parse(raw));
  if (Object.keys(cursors).length !== accounts.length || accounts.some((a) => !Object.hasOwn(cursors, a.id)))
    throw Error("Trial account set changed.");
  return cursors;
}

// Changing the membership of an Item must not reset the progress of
// accounts that remain linked. New streams always start with a null cursor.
export function reselectCursors(raw: string | null, previous: { id: string }[], selected: { id: string }[]) {
  if (!previous.length || !selected.length) throw Error("Missing trial accounts.");
  const old = previous.length === 1 ? { [previous[0].id]: raw } : groupedCursors(raw, previous);
  const cursor = (id: string) => (Object.hasOwn(old, id) ? old[id] : null);
  if (selected.length === 1) return cursor(selected[0].id);
  const cursors = Object.fromEntries(selected.map(({ id }) => [id, cursor(id)]));
  return JSON.stringify({ version: 1, cursors });
}
