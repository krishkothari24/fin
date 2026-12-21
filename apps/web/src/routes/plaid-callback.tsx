import { Link } from "react-router";
import { clearPendingLink, useLinkSession } from "@/hooks/use-link-session";

export default function PlaidCallback() {
  const { hasSession, connecting } = useLinkSession(true);
  return (
    <div className="panel mx-auto max-w-lg p-6">
      <h1>{connecting ? "Syncing accounts" : hasSession ? "Resuming Plaid" : "Bank session unavailable"}</h1>
      <p className="muted my-4">
        {hasSession
          ? "Complete your connection in the secure Plaid window."
          : "The link may have expired or been opened in a different browser tab. Start a new connection in Accounts."}
      </p>
      {!connecting && (
        <Link className="text-link" to="/accounts" onClick={clearPendingLink} replace>
          Return to accounts →
        </Link>
      )}
    </div>
  );
}
