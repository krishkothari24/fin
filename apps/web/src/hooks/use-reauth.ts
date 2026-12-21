import { useLinkSession } from "./use-link-session";

export function useReauth() {
  const { start, preparingItemId, activeItemId } = useLinkSession();
  return {
    reauth: (id: string) => start("/items/" + id + "/reauth-token", id),
    preparingItemId,
    activeItemId,
  };
}
