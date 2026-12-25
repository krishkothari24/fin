import { EntryEditor } from "@/components/entry-editor";
import { useEffect, useMemo, useRef, useState } from "react";
import { StatementError } from "@/lib/statement-pdf";
import { prepareStatement } from "@/lib/statement-csv";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { FileUp, Plus, Download, CheckCircle2, LockKeyhole } from "lucide-react";
import { z } from "zod";
import {
  accountKinds,
  readOfx,
  type AccountDto,
  type ImportInput,
  type ImportResult,
  type ImportKind,
  type StatementPeriod,
  type CardStatement,
} from "@fin/shared";
import { useAccounts, useLiabilities } from "@/lib/queries";
import { currentDay, money } from "@/lib/format";
import { api } from "@/lib/api";
import { isLocal } from "@/lib/local";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Modal, ModalActions, ModalCancelButton } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";

const labels = [
  "Checking",
  "Savings",
  "Credit card",
  "Taxable brokerage",
  "Roth IRA",
  "Traditional IRA",
  "401(k)",
  "Mortgage",
  "Student loan",
];
const amount = z.string().regex(/^-?\d{1,15}(\.\d{1,4})?$/, "Enter the balance in dollars without commas.");
const examples: Record<ImportKind, string> = {
  balances: "Date,Balance\n2025-11-30,2450.00\n2025-12-31,2725.50",
  transactions:
    "Date,Description,Amount,Category,Time,ID\n2026-01-03,Corner Cafe,-8.75,Food,08:42,001\n2026-01-04,Payroll,2000,Income,,002",
  positions:
    "Symbol,Name,Type,Quantity,Price,Cost Basis,Acquired\nVTI,Total Stock Market,etf,10,300,2750,2025-03-14\nVTI,Total Stock Market,etf,5,300,1550,2026-01-05\nCASH,Settlement,cash,75,1,75,",
  activity:
    "Date,Action,Symbol,Quantity,Price,Amount,ID\n2026-01-02,contribution,,,,1550,001\n2026-01-05,buy,VTI,5,310,1550,002",
};
function AccountForm({
  account,
  onClose,
  onSave,
}: {
  account?: AccountDto;
  onClose: () => void;
  onSave: (id: string) => void;
}) {
  const [kind, setKind] = useState(account?.subtype ?? "checking");
  const { data } = useLiabilities();
  const debt = data?.liabilities.find((l) => l.accountId === account?.id);
  const { showToast } = useToast();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async (form: FormData) => {
      const values = Object.fromEntries([...form.entries()].filter(([, v]) => v !== ""));
      const checked = amount.safeParse(values.balance);
      if (!checked.success) throw Error(checked.error.issues[0].message);
      return account
        ? api.put<{ id: string }>("/imports/" + account.id + "/balance", values)
        : api.post<{ id: string }>("/imports/accounts", values);
    },
    onSuccess: async (result) => {
      await client.invalidateQueries();
      onSave(result.id);
      showToast(account ? "Balance updated" : "Account added");
    },
  });
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={account ? "Update " + account.name : "Add an account"}
      description="Use the current statement balance in USD. Enter debt as a positive amount owed."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(new FormData(e.currentTarget));
        }}
      >
        {!account && (
          <>
            <FormField label="Account type">
              <select className="input" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                {accountKinds.map((v, i) => (
                  <option value={v} key={v}>
                    {labels[i]}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Institution">
              <input
                className="input"
                name="institution"
                required
                maxLength={100}
                placeholder="Bank or broker"
              />
            </FormField>
            <FormField label="Account name">
              <input className="input" name="name" required maxLength={100} placeholder="Everyday checking" />
            </FormField>
          </>
        )}
        <FormField label="Current balance ($)">
          <input
            className="input"
            name="balance"
            required
            inputMode="decimal"
            placeholder="0.00"
            defaultValue={account?.currentBalance ?? "0"}
          />
        </FormField>
        {["credit card", "mortgage", "student"].includes(kind) && (
          <div className="grid grid-cols-2 gap-3" key={debt?.id}>
            <FormField label="Minimum due ($)">
              <input
                className="input"
                name="minimum"
                inputMode="decimal"
                defaultValue={debt?.minimumPaymentAmount ?? ""}
              />
            </FormField>
            <FormField label="APR (%)">
              <input
                className="input"
                name="apr"
                inputMode="decimal"
                defaultValue={debt?.aprPercentage ?? ""}
              />
            </FormField>
            <div className="col-span-2">
              <FormField label="Next payment due">
                <input
                  className="input"
                  name="due"
                  type="date"
                  defaultValue={debt?.nextPaymentDueDate ?? ""}
                />
              </FormField>
            </div>
          </div>
        )}
        {save.error && (
          <p role="alert" className="text-danger">
            {save.error.message}
          </p>
        )}
        <ModalActions>
          <ModalCancelButton>Cancel</ModalCancelButton>
          <button className="primary" disabled={save.isPending}>
            {account ? "Update balance" : "Save account"}
          </button>
        </ModalActions>
      </form>
    </Modal>
  );
}

export function FileForm({
  account,
  linked = false,
  balances = false,
}: {
  account: AccountDto;
  linked?: boolean;
  balances?: boolean;
}) {
  const invest = account.type === "investment";
  const [params] = useSearchParams();
  const [kind, setKind] = useState<ImportKind>(
    linked
      ? invest || balances
        ? "balances"
        : "transactions"
      : params.get("kind") === "balances"
        ? "balances"
        : invest
          ? "positions"
          : "transactions",
  );
  const [positive, setPositive] = useState(false);
  const [csv, setCsv] = useState("");
  const [sourceId, setSource] = useState("");
  const [fileSelected, setFileSelected] = useState(false);
  const [statement, setStatement] = useState<{
    suffix: string;
    count: number;
    pending: number;
    pdf?: {
      files: number;
      start: string;
      end: string;
      gaps: number;
      periods?: StatementPeriod[];
      cardStatements?: CardStatement[];
      sourceCounts?: { matched: number; pdfOnly: number; csvOnly: number };
    };
  } | null>(null);
  const [reading, setReading] = useState(false);
  const activeRead = useRef<AbortController | null>(null);
  useEffect(() => () => activeRead.current?.abort(), []);
  const [fillCloses, setFillCloses] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const canReadOfx = kind === "transactions" && ["credit", "depository"].includes(account.type);
  const [asOf, setAsOf] = useState(currentDay());
  const [error, setError] = useState("");
  const client = useQueryClient();
  const positions = kind === "positions";
  const history = kind === "balances";
  const canReadWells =
    isLocal &&
    linked &&
    account.type === "depository" &&
    /\bwells\s+fargo\b/i.test(account.institutionName ?? "") &&
    /^\d{4}$/.test(account.mask ?? "");
  const canReadCard =
    isLocal &&
    account.type === "credit" &&
    /\bcapital\s*one\b/i.test(account.institutionName ?? "") &&
    (linked ? /^\d{4}$/.test(account.mask ?? "") : account.source === "import" && !history);
  const canReadPdf = canReadCard || canReadWells;
  const cycles = statement?.pdf?.cardStatements;
  const counts = statement?.pdf?.sourceCounts;
  const fileLabel = canReadCard
    ? history
      ? "Choose Capital One PDFs or a balance CSV"
      : "Choose Capital One PDFs and an optional CSV"
    : canReadWells
      ? history
        ? "Choose Wells Fargo PDFs or a balance CSV"
        : "Choose Wells Fargo PDFs or a CSV, OFX or QFX file"
      : canReadOfx
        ? "Choose a CSV, OFX or QFX file"
        : "Choose a CSV file";
  const kinds: ImportKind[] = invest
    ? linked
      ? ["balances"]
      : ["positions", "activity", "balances"]
    : ["transactions", "balances"];
  const prepared = useMemo(() => (statement ? null : prepareStatement(csv)), [csv, statement]);
  const sources = prepared?.accounts;
  const source = sources?.length === 1 ? sources[0] : sources?.find((s) => s.value === sourceId);
  // Never fall back to uploading the whole file when a selection is missing.
  const wrongCard =
    canReadCard &&
    linked &&
    source?.label.match(/^••••(\d{4})$/)?.[1] &&
    !source.label.endsWith(account.mask!);
  const selectedCsv = wrongCard ? undefined : prepared ? source?.csv : csv;
  const cardExport =
    canReadCard &&
    !history &&
    !!source &&
    selectedCsv?.startsWith("Transaction Date,Posted Date,Description,Category,Debit,Credit\n");
  const action = useMutation({
    gcTime: linked || canReadCard ? 0 : undefined,
    mutationFn: (confirmation?: string) => {
      if (!selectedCsv) throw Error("Choose a source account before previewing the import.");
      return api.post<ImportResult>("/imports/" + account.id + (linked ? "/history" : ""), {
        csv: selectedCsv,
        kind,
        expensesPositive: statement || cardExport ? false : positive,
        periods: statement?.pdf?.periods,
        cardStatements: cycles ?? (cardExport ? [] : undefined),
        fillCloses: cycles ? fillCloses : undefined,
        asOf,
        confirmation,
      } satisfies ImportInput);
    },
    onSuccess: async (r) => {
      if (r.applied) {
        setCsv("");
        setSource("");
        setFileSelected(false);
        setStatement(null);
        await client.invalidateQueries();
      }
    },
  });
  const result = action.data;
  const alreadySaved = (result?.duplicates ?? 0) + (result?.history?.protectedMatched ?? 0);
  const outsideWindow =
    (result?.history?.outside ?? 0) -
    (result?.history?.protectedMatched ?? 0) -
    (result?.history?.protectedMissing ?? 0);
  const canApply = !!(result?.changes || result?.history?.addedDays || result?.closes?.changes);
  const requireReview = linked || !!cycles || cardExport;
  function clear() {
    action.reset();
    setConfirmed(false);
    setError("");
  }
  return (
    <div className={linked ? "grid min-w-0 gap-4" : "panel grid min-w-0 gap-5 p-5 sm:p-6"}>
      <div className="row flex-wrap">
        {!linked && <h2>{invest ? "Investment data" : "Bank data"}</h2>}
        {kinds.length > 1 && (
          <div className="segmented flex-wrap">
            {kinds.map((t) => (
              <button
                aria-pressed={kind === t}
                key={t}
                disabled={action.isPending || reading}
                onClick={() => {
                  if (kind !== t) {
                    clear();
                    setKind(t);
                    setCsv("");
                    setSource("");
                    setFileSelected(false);
                    setStatement(null);
                  }
                }}
              >
                {t === "positions"
                  ? "Holdings"
                  : t === "transactions"
                    ? "Transactions"
                    : t === "balances"
                      ? "Balance history"
                      : "Trade history"}
              </button>
            ))}
          </div>
        )}
      </div>
      {canReadCard ? (
        <div className="grid gap-1 text-[13px] leading-relaxed text-text-secondary-strong">
          <p>
            {history
              ? "Choose up to 26 Capital One PDFs or a Date, Balance CSV. Fin adds missing statement balances on the dates they closed."
              : "Choose up to 26 original Capital One card statements together. You can include one transaction CSV for the same card. Fin checks the totals and counts overlapping transactions once."}
          </p>
          <p>
            {linked
              ? "The current balance, saved snapshots and Plaid history stay unchanged."
              : "Check the card ending before you confirm. Your current balance and saved snapshots stay unchanged."}{" "}
            PDFs stay in this browser. Only extracted rows and statement totals go to your local Fin app.
          </p>
          {!history && <p>For transactions alone, you can also choose one CSV, OFX or QFX file.</p>}
        </div>
      ) : linked ? (
        <div className="text-[13px] leading-relaxed text-text-secondary-strong">
          {history
            ? canReadWells
              ? "Add the closing balance from each monthly statement or use a Date, Balance CSV. Fin skips dates already saved."
              : "Upload a CSV with Date and Balance columns for actual daily or monthly closing balances from the past 24 months through yesterday. Fin skips dates already saved. Enter debt as a positive amount."
            : "Choose posted transactions from the past 24 months. Fin only adds dates before the original Plaid history window. Use complete days. CSV files need a header."}{" "}
          Your current balance and connection stay unchanged.
          {canReadWells && (
            <p className="mt-2">
              Choose up to 26 original Wells Fargo monthly PDFs together. Fin reads them in this browser and
              checks totals for the account ending in {account.mask}. Preview sends extracted rows, period
              dates and row counts to your local app. The PDFs stay in the browser.{" "}
              {!history &&
                "Fin includes the full statement that crosses the 24-month cutoff. Dates covered by Plaid stay protected."}
            </p>
          )}
        </div>
      ) : (
        <>
          <p className="text-[13px] leading-relaxed text-text-secondary-strong">
            {history
              ? "Add historical daily or month-end balances through yesterday. Enter debts as positive amounts owed. This only replaces the dates in the file. Current balance and holdings stay unchanged."
              : positions
                ? "Provide the full account snapshot, including cash. Each row is one position or lot. Use total cost basis for that row and the same current price for all lots of a ticker. This replaces the holdings and current balance."
                : invest
                  ? "Append trades, dividends, fees, deposits, contributions or withdrawals. Leave Symbol, Quantity and Price empty for cash movements. Activity leaves holdings and balances unchanged."
                  : "Use a signed Amount column or separate Debit and Credit columns. Include a unique ID if available. Categorize transfers and card payments to keep them out of spending. History won’t change the statement balance."}
          </p>
          <div className="relative min-w-0 rounded-lg border bg-bg/70 px-3 py-2.5">
            <a
              className="text-link absolute top-2.5 right-3"
              download={"fin-" + kind + ".csv"}
              href={"data:text/csv;charset=utf-8," + encodeURIComponent(examples[kind])}
            >
              <Download size={13} /> Template
            </a>
            <details>
              <summary className="cursor-pointer pr-24 font-medium">CSV example</summary>
              <pre className="mt-2 overflow-auto pb-1 text-[11px] leading-5 text-text-secondary-strong">
                {examples[kind]}
              </pre>
            </details>
          </div>
        </>
      )}
      <fieldset className="grid min-w-0 gap-4" disabled={action.isPending || reading}>
        {positions && (
          <FormField label="Price date">
            <input
              className="input"
              type="date"
              max={currentDay()}
              value={asOf}
              onChange={(e) => {
                clear();
                setAsOf(e.target.value);
              }}
            />
          </FormField>
        )}
        {kind === "transactions" && !statement && (!canReadCard || (!!csv && !cardExport)) && (
          <FormField label="How does your statement show purchases?">
            <select
              className="input"
              value={String(positive)}
              onChange={(e) => {
                clear();
                setPositive(e.target.value === "true");
              }}
            >
              <option value="false">Negative amounts (−$10 spent)</option>
              <option value="true">Positive amounts (+$10 spent)</option>
            </select>
          </FormField>
        )}
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-accent/40 bg-accent/5 p-5 text-accent hover:bg-accent/10 focus-within:ring">
          <FileUp size={17} />
          {reading ? "Checking statement…" : fileLabel}
          <input
            type="file"
            multiple={canReadPdf}
            accept={
              (canReadOfx ? ".csv,text/csv,.ofx,.qfx" : ".csv,text/csv") +
              (canReadPdf ? ",.pdf,application/pdf" : "")
            }
            aria-label={fileLabel}
            className="sr-only"
            onChange={async (e) => {
              const files = Array.from(e.target.files ?? []);
              const file = files[0];
              e.target.value = "";
              if (!file) return;
              clear();
              setCsv("");
              setSource("");
              setFileSelected(true);
              setStatement(null);
              if (files.some((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf")) {
                if (!canReadPdf || (linked && !account.mask)) {
                  setError(
                    "Choose a supported Wells Fargo deposit account or Capital One credit card to import PDFs.",
                  );
                  return;
                }
                const controller = new AbortController();
                activeRead.current = controller;
                setReading(true);
                try {
                  const { readStatementFiles } = await import("@/lib/statement-files");
                  const { csv: converted, ...summary } = await readStatementFiles(
                    files,
                    account.mask ?? "",
                    history,
                    controller.signal,
                    canReadCard,
                  );
                  if (controller.signal.aborted) return;
                  setStatement(summary);
                  setCsv(converted);
                  setPositive(false);
                } catch (e) {
                  if (!controller.signal.aborted)
                    setError(
                      e instanceof StatementError
                        ? e.message
                        : "Couldn’t read the PDF locally. Try a CSV export.",
                    );
                } finally {
                  activeRead.current = null;
                  if (!controller.signal.aborted) setReading(false);
                }
                return;
              }
              if (files.length !== 1) {
                setError("Choose one CSV, OFX or QFX file at a time.");
                return;
              }
              if (file.size > 1500000) {
                setError("Split the file into parts under 1.5 MB.");
                return;
              }
              setReading(true);
              try {
                const bytes = new Uint8Array(await file.arrayBuffer());
                const head = new TextDecoder().decode(bytes.subarray(0, 4096));
                if (head.startsWith("%PDF-"))
                  throw Error("Choose a supported statement with its original .pdf extension.");
                if (/\.(ofx|qfx)$/i.test(file.name) || /OFXHEADER\s*:|<OFX\s*>/i.test(head)) {
                  if (!canReadOfx)
                    throw Error("Choose Transactions on a bank or card account to import OFX or QFX.");
                  const { csv: converted, ...summary } = await readOfx(bytes, account.type);
                  if (
                    linked &&
                    summary.suffix &&
                    account.mask &&
                    /^\d{4}$/.test(account.mask) &&
                    account.mask !== summary.suffix
                  )
                    throw Error(
                      "The statement and linked account have different last four digits. Check the account before importing.",
                    );
                  setStatement(summary);
                  setCsv(converted);
                  setPositive(false);
                } else setCsv(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
              } catch (err) {
                setError(
                  err instanceof Error && !(err instanceof TypeError)
                    ? err.message
                    : "Could not read this file. Use a UTF-8 CSV or supported statement.",
                );
              } finally {
                setReading(false);
              }
            }}
          />
        </label>
        {statement ? (
          <div className="rounded-xl border bg-bg/60 p-4 text-sm">
            <strong>
              {statement.count}{" "}
              {history
                ? statement.count === 1
                  ? "closing balance"
                  : "closing balances"
                : statement.count === 1
                  ? "posted entry"
                  : "posted entries"}
              {statement.suffix ? " · Account ending in " + statement.suffix : ""}
            </strong>
            {statement.pdf ? (
              <p className="muted mt-2">
                Totals checked for {statement.pdf.files}{" "}
                {statement.pdf.files === 1 ? "statement" : "statements"} · {statement.pdf.start} through{" "}
                {statement.pdf.end}.
                {counts && (
                  <span className="block">
                    {counts.matched} in both sources counted once · {counts.pdfOnly} only in PDFs ·{" "}
                    {counts.csvOnly} only in CSV
                  </span>
                )}
                {statement.pdf.gaps > 0 && (
                  <span className="block text-alert">
                    Some periods are missing between these statements. You can add them separately.
                  </span>
                )}
              </p>
            ) : (
              <p className="muted mt-2">
                Check that this statement belongs to {account.name}. Purchases are negative. The current
                balance stays unchanged.
                {statement.pending ? " Skipped " + statement.pending + " pending." : ""}
              </p>
            )}
            {cycles && (
              <label className="mt-3 flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={fillCloses}
                  onChange={(event) => {
                    clear();
                    setFillCloses(event.target.checked);
                  }}
                />
                Include missing balances on the statement closing dates
              </label>
            )}
            <button
              type="button"
              className="text-link mt-3"
              onClick={() => {
                clear();
                setStatement(null);
                setCsv("");
              }}
            >
              Clear statement
            </button>
          </div>
        ) : fileSelected && (sources || linked) ? (
          <button
            type="button"
            className="text-link justify-self-start"
            onClick={() => {
              clear();
              setSource("");
              setFileSelected(false);
              setCsv("");
            }}
          >
            Clear file
          </button>
        ) : linked ? null : (
          <FormField label="Or paste CSV, including the header">
            <textarea
              className="input min-h-28 font-mono text-[12px]"
              value={csv}
              onChange={(e) => {
                clear();
                setSource("");
                setFileSelected(false);
                if (/OFXHEADER\s*:|<OFX\s*>/i.test(e.target.value.slice(0, 4096))) {
                  setCsv("");
                  setError("Choose the original OFX or QFX file to process it privately in your browser.");
                  return;
                }
                setCsv(e.target.value);
              }}
              placeholder={examples[kind].split("\n")[0]}
            />
          </FormField>
        )}
        {sources && (
          <div className="grid min-w-0 gap-3 rounded-xl border border-accent/25 bg-accent/5 p-4">
            {sources.length > 1 ? (
              <FormField label="Account in statement">
                <select
                  className="input min-w-0"
                  value={sourceId}
                  onChange={(e) => {
                    clear();
                    setSource(e.target.value);
                  }}
                >
                  <option value="">Choose one of {sources.length} accounts</option>
                  {sources.map((s, i) => (
                    <option key={s.value} value={s.value}>
                      {i + 1}. {s.label} · {s.count} {s.count === 1 ? "row" : "rows"}
                    </option>
                  ))}
                </select>
              </FormField>
            ) : (
              <strong className="break-words">
                {sources[0].label} · {sources[0].count} {sources[0].count === 1 ? "row" : "rows"}
              </strong>
            )}
            <p className="text-[13px] leading-relaxed text-text-secondary-strong">
              {source ? (
                <>
                  Check that <strong>{source.label}</strong> belongs to <strong>{account.name}</strong> before
                  importing.
                </>
              ) : (
                <>
                  Choose the rows that belong to <strong>{account.name}</strong>. Import other accounts
                  separately.
                </>
              )}
            </p>
            <p className="muted">
              Only the chosen rows are sent to Fin. Recognized account and routing columns stay in this
              browser.
            </p>
          </div>
        )}
      </fieldset>
      {wrongCard && (
        <p role="alert" className="text-danger">
          Choose rows for the linked card. The ending digits differ.
        </p>
      )}
      {(action.error || error || prepared?.error) && (
        <p role="alert" className="text-danger">
          {error || prepared?.error || action.error?.message}
        </p>
      )}
      {result && !result.applied && (
        <div className="grid gap-3">
          <h2>Review import</h2>
          {result.history?.protectedMatched !== undefined ? (
            <div className="grid grid-cols-3 gap-2 rounded-xl border p-3 text-sm">
              <div>
                <strong className="block text-lg tabular-nums">{result.changes}</strong>To add
              </div>
              <div>
                <strong className="block text-lg tabular-nums">{alreadySaved}</strong>Already in Fin
              </div>
              <div>
                <strong className="block text-lg tabular-nums">
                  {result.rows - result.changes - alreadySaved}
                </strong>
                Left out
              </div>
            </div>
          ) : (
            <p>
              {result.changes} of {result.rows} {result.rows === 1 ? "row" : "rows"} to import ·{" "}
              {result.duplicates} {result.duplicates === 1 ? "duplicate" : "duplicates"} skipped
            </p>
          )}
          {result.history && (statement?.pdf || cardExport) && !history ? (
            <p className="muted">
              {result.rows === 0
                ? "The statements show no posted transactions for this account."
                : `Fin read ${result.rows} posted ${result.rows === 1 ? "transaction" : "transactions"} for this account.`}
              {result.history.protectedMatched !== undefined && (
                <span className="block">
                  {result.history.protectedMatched} already recorded in the Plaid window.
                  {!!result.duplicates && " " + result.duplicates + " already imported from files."}
                  {!!result.history.protectedMissing && (
                    <span className="text-alert">
                      {" "}
                      {result.history.protectedMissing} in that window couldn’t be matched and were left out.
                      Check the next sync.
                    </span>
                  )}
                </span>
              )}
              {outsideWindow > 0 && (
                <>
                  {" "}
                  Fin skipped {outsideWindow} outside the import dates.
                  {linked && " The Plaid window stays protected."}
                </>
              )}
              {result.history.overlap > 0 && (
                <>
                  {" "}
                  Review {result.history.overlap} {result.history.overlap === 1 ? "entry" : "entries"} on
                  dates that already have other saved activity.
                </>
              )}
              {result.history.start <= result.history.end && (
                <>
                  {" "}
                  Import dates run from {result.history.start} through {result.history.end}.
                </>
              )}
            </p>
          ) : (
            result.history && (
              <p className="muted">
                {result.history.start > result.history.end
                  ? "These dates fall inside the protected Plaid window."
                  : "Eligible posting dates are " +
                    result.history.start +
                    " through " +
                    result.history.end +
                    "."}{" "}
                Skipped {result.history.outside} outside the date range and {result.history.overlap} on dates
                already saved.
              </p>
            )
          )}
          {result.closes && (
            <div className="rounded-lg border p-3 text-sm">
              <p>
                {result.closes.changes} new statement {result.closes.changes === 1 ? "balance" : "balances"} ·{" "}
                {result.closes.duplicates} already saved
              </p>
              {!!result.closes.conflicts && (
                <p className="text-alert">
                  {result.closes.conflicts} closing dates have a different balance saved. Fin will keep the
                  existing values.
                </p>
              )}
              {!!result.closes.outside && (
                <p className="muted">{result.closes.outside} outside the historical balance window.</p>
              )}
              {!!result.closes.changes && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-accent">Review new closing balances</summary>
                  {result.closes.preview.map((r) => (
                    <div className="row justify-between" key={r.date}>
                      <span>{r.date}</span>
                      <span>{money(r.amount)}</span>
                    </div>
                  ))}
                </details>
              )}
            </div>
          )}
          {!!result.history?.addedDays && (
            <p className="muted">
              Add {result.history.addedDays} days of statement coverage, including days without activity. Fin
              saves the dates with this account.
            </p>
          )}
          {!!result.history?.conflictingPeriods && (
            <p className="text-alert" role="alert">
              {result.history.conflictingPeriods} statement periods differ from saved activity. Review the
              overlap. Fin won’t add coverage for those periods.
            </p>
          )}
          {history && linked ? null : history ? (
            <p className="text-alert">
              Replaces {result.replaced} earlier balances. Today’s balance stays the same.
            </p>
          ) : positions ? (
            <p className="text-alert">
              Replaces {result.replaced} existing positions and sets the balance to {money(result.total)}.
            </p>
          ) : (
            <p className="muted">
              Net cash movement {money(-Number(result.total))} · negative means money out.
            </p>
          )}
          {!!result.changes && (
            <div className="min-w-0 overflow-auto">
              <table className="fin-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>{history ? "Balance" : positions ? "Value" : "Cash"}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.preview.map((r, i) => (
                    <tr key={i}>
                      <td>{r.date}</td>
                      <td>
                        {r.name}
                        <div className="muted">{r.description}</div>
                      </td>
                      <td>{money(positions || history ? r.amount : -Number(r.amount))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">First {result.preview.length} new rows</p>
            </div>
          )}
        </div>
      )}
      {requireReview && result && !result.applied && canApply && (
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I
          checked the account, dates and amounts for {account.name}
          {cycles && statement?.suffix ? " ending in " + statement.suffix : ""}.
        </label>
      )}
      {result?.applied && (
        <div role="status" className="row flex-wrap rounded-xl bg-success/10 p-3 text-success">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 size={16} />
            {result.changes} {result.changes === 1 ? "row" : "rows"} imported
            {!!result.closes?.changes &&
              " · " +
                result.closes.changes +
                (result.closes.changes === 1 ? " closing balance added" : " closing balances added")}
            {!!result.history?.addedDays &&
              " · " + result.history.addedDays + " days of statement coverage added"}
          </span>
          <Link
            className="text-link"
            to={
              history
                ? "/net-worth"
                : invest
                  ? "/investments" + (positions ? "" : "?tab=activity")
                  : "/transactions?account=" + account.id
            }
          >
            View {history ? "net worth" : invest ? "investments" : "transactions"} →
          </Link>
        </div>
      )}
      {!result || result.applied ? (
        <button
          className="primary"
          disabled={!selectedCsv?.trim() || action.isPending || reading || !!error}
          onClick={() => action.mutate(undefined)}
        >
          Preview import
        </button>
      ) : (
        <div className="row">
          <button className="btn" onClick={clear}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={action.isPending || !canApply || (requireReview && !confirmed)}
            onClick={() => action.mutate(result.confirmation)}
          >
            {result.closes?.changes
              ? result.changes
                ? "Import transactions and balances"
                : "Import balances"
              : history
                ? "Import balances"
                : positions
                  ? "Replace holdings"
                  : !result.changes && result.history?.addedDays
                    ? "Save coverage"
                    : "Import rows"}
          </button>
        </div>
      )}
    </div>
  );
}

export function ImportRoute() {
  const { session, signOut } = useAuth();
  const { data: accounts } = useAccounts();
  const available = accounts?.filter((a) => a.source === "import") ?? [];
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<"new" | "edit">();
  const current = available.find((a) => a.id === params.get("account")) ?? available[0];
  if (isLocal && session?.user.email === "Sample data")
    return (
      <section className="panel mx-auto mt-12 max-w-lg p-7">
        <LockKeyhole className="mb-5 text-accent" />
        <h1>Use your own data</h1>
        <p className="my-4 text-text-secondary">
          Your accounts and CSV imports belong in your password-protected workspace. The sample workspace is
          shared on this device.
        </p>
        <button className="primary" onClick={signOut}>
          Open personal workspace
        </button>
      </section>
    );
  return (
    <div className="mx-auto max-w-[1000px]">
      <div className="heading">
        <h1>Import data</h1>
        <button className="primary" onClick={() => setDialog("new")}>
          <Plus size={16} />
          Add account
        </button>
      </div>
      {!current ? (
        <div className="panel p-7">
          <h2>Start with a bank, card or investment account</h2>
          <p className="mt-2 text-text-secondary">
            Add a USD balance, then enter records by hand or import CSV files. Bank and card accounts also
            accept OFX and QFX statements.
            {isLocal && " For Capital One PDFs, choose Credit card and enter Capital One as the institution."}
          </p>
        </div>
      ) : (
        <div className="grid items-start gap-5 md:grid-cols-[260px_minmax(0,1fr)]">
          <section className="panel grid gap-4 p-5">
            <FormField label="Import into">
              <select
                value={current.id}
                className="input"
                onChange={(e) => setParams({ account: e.target.value })}
              >
                {available.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.institutionName}
                  </option>
                ))}
              </select>
            </FormField>
            <div>
              <div className="muted">
                {current.subtype} · {current.institutionName}
              </div>
              <div className="mt-1 text-2xl font-semibold">{money(current.currentBalance ?? 0)}</div>
            </div>
            <button className="btn" onClick={() => setDialog("edit")}>
              Update balance
            </button>
            <button
              className="btn"
              onClick={() =>
                setParams({
                  account: current.id,
                  edit: current.type === "investment" ? "positions" : "transaction",
                })
              }
            >
              <Plus size={14} />
              {current.type === "investment" ? "Edit holdings" : "Add transaction"}
            </button>
            {current.type === "investment" && (
              <button className="btn" onClick={() => setParams({ account: current.id, edit: "trade" })}>
                <Plus size={14} />
                Record activity
              </button>
            )}
            <p className="muted">
              Only import accounts you track by hand. Avoid duplicating linked accounts.
            </p>
            <Link className="text-link" to="/accounts">
              Manage accounts →
            </Link>
          </section>
          {params.get("edit") ? (
            <EntryEditor
              key={current.id + params.get("edit")}
              trade={current.type === "investment" && params.get("edit") === "trade"}
              account={current}
              onBack={() => setParams({ account: current.id })}
            />
          ) : (
            <FileForm key={current.id} account={current} />
          )}
        </div>
      )}
      {dialog && (
        <AccountForm
          account={dialog === "edit" ? current : undefined}
          onClose={() => setDialog(undefined)}
          onSave={(id) => {
            setParams({ account: id });
            setDialog(undefined);
          }}
        />
      )}
    </div>
  );
}
