import { useLinkSession } from "./use-link-session";

export function usePlaidConnect() {
  const { start, starting, connecting } = useLinkSession();
  return {
    connect: (brokerage = false) => start(brokerage ? "/plaid/investment-link-token" : "/plaid/link-token"),
    starting,
    connecting,
  };
}
