import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";

export function IPhonePairing() {
  const code = useMutation({
    mutationFn: () => api.post<{ code: string; expires: number }>("/local/iphone-sync/pair-code"),
  });
  const revoke = useMutation({
    mutationFn: () => api.post<void>("/local/iphone-sync/revoke"),
    onSuccess: () => code.reset(),
  });

  return (
    <section className="panel grid gap-2 p-4" aria-labelledby="iphone-pairing">
      <h2 id="iphone-pairing">Sync to iPhone</h2>
      <p className="text-sm text-text-secondary">Pair Fin on your iPhone with this Mac’s connected bank and investment accounts. Pairing lasts until Fin locks on the Mac.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn" type="button" disabled={code.isPending || revoke.isPending} onClick={() => code.mutate()}>Generate pairing code</button>
        <button className="btn" type="button" disabled={code.isPending || revoke.isPending} onClick={() => revoke.mutate()}>Revoke iPhone access</button>
      </div>
      {(code.error || revoke.error) && <p role="alert" className="text-danger">{code.error?.message ?? revoke.error?.message}</p>}
      {revoke.isSuccess && !code.data && <p role="status">iPhone access revoked.</p>}
      {code.data && (
        <>
          <p className="text-sm">Enter this one-time code in Bank sync on your iPhone within five minutes.</p>
          <code className="break-all text-sm">{code.data.code}</code>
        </>
      )}
    </section>
  );
}
