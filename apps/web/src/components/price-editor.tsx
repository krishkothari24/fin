import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Download } from "lucide-react";
import type { AccountDto, HoldingDto, PricePreview, PriceUpdateInput } from "@fin/shared";
import { api } from "@/lib/api";
import { currentDay, formatDate, money } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { Modal, ModalActions, ModalCancelButton } from "./ui/dialog";
import { FormField } from "./ui/form-field";

export function PriceEditor({
  account,
  accounts,
  holdings,
}: {
  account: string | null;
  accounts: AccountDto[];
  holdings: HoldingDto[];
}) {
  const [open, setOpen] = useState(false);
  const valid = accounts.filter(
    (a) =>
      a.source === "import" &&
      a.currency === "USD" &&
      a.type === "investment" &&
      !a.isHidden &&
      (!account || a.id === account),
  );
  const rows = holdings.filter(
    (h) =>
      valid.some((a) => a.id === h.accountId) &&
      !!h.security.tickerSymbol &&
      h.security.tickerSymbol !== "CASH" &&
      h.security.type !== "cash",
  );
  if (!rows.length) return null;
  const active = valid.filter((a) => rows.some((h) => h.accountId === a.id));
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}>
        <RefreshCw size={15} />
        Update prices
      </button>
      {open && <PriceDialog accounts={active} rows={rows} close={() => setOpen(false)} />}
    </>
  );
}
function PriceDialog({
  accounts,
  rows,
  close,
}: {
  accounts: AccountDto[];
  rows: HoldingDto[];
  close: () => void;
}) {
  const [asOf, setAsOf] = useState(currentDay);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [csv, setCsv] = useState("");
  const [mode, setMode] = useState<"form" | "csv">("form");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<PriceUpdateInput>();
  const [preview, setPreview] = useState<PricePreview>();
  const client = useQueryClient();
  const { showToast } = useToast();
  const symbols = [...new Set(rows.map((h) => h.security.tickerSymbol!))].sort();
  const template = "Symbol,Price\n" + symbols.map((s) => s + ",").join("\n");
  const action = useMutation({
    mutationFn: (input: PriceUpdateInput) => api.post<PricePreview>("/imports/prices", input),
    onError: (e) => {
      setError(e.message);
      setPreview(undefined);
    },
    onSuccess: async (result) => {
      if (!result.applied) {
        setPreview(result);
        return;
      }
      await client.invalidateQueries();
      showToast(
        "Updated " + result.positions.length + " position" + (result.positions.length === 1 ? "" : "s") + ".",
      );
      close();
    },
  });
  const changed = symbols.filter((s) => !!prices[s]?.trim());
  const submit = () => {
    setError("");
    const value: PriceUpdateInput = {
      asOf,
      accountIds: accounts.map((a) => a.id),
      csv:
        mode === "csv" ? csv : "Symbol,Price\n" + changed.map((s) => s + "," + prices[s].trim()).join("\n"),
    };
    setDraft(value);
    action.mutate(value);
  };
  return (
    <Modal
      open
      onOpenChange={(value) => {
        if (!value && !action.isPending) close();
      }}
      title={preview ? "Review price changes" : "Update prices"}
      description={
        preview
          ? "Only the positions listed below will change."
          : "Enter USD prices for the imported accounts below. Use the Holdings account filter to limit the update."
      }
    >
      {preview && draft ? (
        <div className="space-y-4">
          <div>
            <p className="muted">Change in value · Prices as of {formatDate(preview.asOf)}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {Number(preview.change) > 0 ? "+" : ""}
              {money(preview.change)}
            </p>
          </div>
          {preview.balances.map((b) => (
            <section key={b.accountId} className="rounded-xl border p-3">
              <div className="font-semibold">{b.name}</div>
              <div className="mt-1 break-words text-sm tabular-nums">
                {money(b.before)} → {money(b.after)}
              </div>
              {preview.positions
                .filter((p) => p.accountId === b.accountId)
                .map((p) => (
                  <div
                    className="mt-3 flex flex-wrap justify-between gap-1 border-t pt-2 text-xs"
                    key={p.symbol}
                  >
                    <span>
                      {p.symbol} · {p.quantity} units
                    </span>
                    <span className="tabular-nums">
                      {"$" + p.oldPrice} → {"$" + p.newPrice}
                    </span>
                  </div>
                ))}
            </section>
          ))}
          <p className="muted">
            Fin updates today’s balances by the change in market value. Share counts, cost basis, cash and
            prior balances stay unchanged.
          </p>
          <ModalActions>
            <button className="btn" disabled={action.isPending} onClick={() => setPreview(undefined)}>
              Back
            </button>
            <button
              className="primary"
              disabled={action.isPending}
              onClick={() => action.mutate({ ...draft, confirmation: preview.confirmation })}
            >
              {action.isPending ? "Saving…" : "Save prices"}
            </button>
          </ModalActions>
        </div>
      ) : (
        <>
          <fieldset className="grid min-w-0 gap-4" disabled={action.isPending || reading}>
            <p className="rounded-lg bg-bg p-3 text-sm [overflow-wrap:anywhere]">
              {accounts.map((a) => [a.institutionName, a.name].filter(Boolean).join(" · ")).join(", ")}
            </p>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <FormField label="Price date">
                <input
                  type="date"
                  className="input"
                  max={currentDay()}
                  value={asOf}
                  onChange={(e) => setAsOf(e.target.value)}
                />
              </FormField>
              <div className="segmented">
                <button
                  aria-pressed={mode === "form"}
                  onClick={() => {
                    setMode("form");
                    setError("");
                  }}
                >
                  By ticker
                </button>
                <button
                  aria-pressed={mode === "csv"}
                  onClick={() => {
                    setMode("csv");
                    setError("");
                  }}
                >
                  CSV
                </button>
              </div>
            </div>
            {mode === "form" ? (
              <>
                <p className="muted">Leave a field blank to keep the current price and date.</p>
                <div className="max-h-[38dvh] overflow-auto">
                  {symbols.map((symbol) => {
                    const matches = rows.filter((h) => h.security.tickerSymbol === symbol);
                    const first = matches[0];
                    const same = matches.every(
                      (h) => h.institutionPrice === first.institutionPrice && h.priceDate === first.priceDate,
                    );
                    return (
                      <label key={symbol} className="flex items-center justify-between gap-2 border-b py-2">
                        <span className="min-w-0">
                          <strong>{symbol}</strong>
                          <span className="muted mt-0.5 block">
                            {same
                              ? "$" +
                                first.institutionPrice +
                                (first.priceDate ? " · " + formatDate(first.priceDate) : "")
                              : "Prices or dates vary"}
                          </span>
                          {matches.length > 1 && (
                            <span className="muted block">{matches.length} accounts</span>
                          )}
                        </span>
                        <input
                          className="input w-[112px] max-w-[42%] text-right tabular-nums"
                          aria-label={"New price for " + symbol}
                          inputMode="decimal"
                          placeholder="USD"
                          maxLength={20}
                          value={prices[symbol] ?? ""}
                          onChange={(e) => setPrices({ ...prices, [symbol]: e.target.value })}
                        />
                      </label>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <a
                  className="text-link"
                  download="fin-prices.csv"
                  href={"data:text/csv;charset=utf-8," + encodeURIComponent(template)}
                >
                  <Download size={14} />
                  Download held tickers
                </a>
                <input
                  aria-label="Upload price CSV"
                  type="file"
                  className="max-w-full text-xs"
                  accept=".csv,text/csv"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    setCsv("");
                    setError("");
                    setReading(true);
                    try {
                      if (file.size > 100000) throw Error();
                      setCsv(await file.text());
                    } catch {
                      setError("Use a CSV file under 100 KB.");
                    } finally {
                      setReading(false);
                    }
                  }}
                />
                <FormField label="Symbol and unit price">
                  <textarea
                    className="input min-h-32 font-mono text-xs"
                    placeholder={"Symbol,Price\nVTI,300.25"}
                    value={csv}
                    onChange={(e) => {
                      setCsv(e.target.value);
                      setError("");
                    }}
                  />
                </FormField>
                <p className="muted">Use one row per ticker and remove any rows without a new price.</p>
              </>
            )}
          </fieldset>
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          )}
          <ModalActions>
            <ModalCancelButton>Cancel</ModalCancelButton>
            <button
              className="primary"
              disabled={
                action.isPending || reading || !asOf || (mode === "csv" ? !csv.trim() : !changed.length)
              }
              onClick={submit}
            >
              Review prices
            </button>
          </ModalActions>
        </>
      )}
    </Modal>
  );
}
