import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import type { AccountDto, ImportInput, ImportResult, PositionDraft, PositionInput } from "@fin/shared";
import { api } from "@/lib/api";
import { currentDay, formatDate, money } from "@/lib/format";
import { BUDGETABLE_CATEGORIES, categoryLabel } from "@/lib/schemas/budget";
import { FormField } from "@/components/ui/form-field";

// One parser, preview, duplicate check and database transaction for both
// manual and file-based entries. The generated CSV never goes to the disk.
const csv = (rows: string[][]) =>
  rows.map((row) => row.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(",")).join("\n");
type EditorProps = { account: AccountDto; trade?: boolean; onBack: () => void };

export function EntryEditor({ account, onBack, trade = false }: EditorProps) {
  const investment = account.type === "investment" && !trade;
  const url = "/imports/" + account.id;
  const client = useQueryClient();
  const [preview, setPreview] = useState<{ input: ImportInput; result: ImportResult }>();
  const action = useMutation({
    mutationFn: (input: ImportInput) => api.post<ImportResult>(url, input),
    onSuccess: async (result, input) => {
      setPreview({ input, result });
      if (result.applied) await client.invalidateQueries();
    },
  });
  const draft = useQuery({
    queryKey: ["position-draft", account.id],
    queryFn: () => api.get<PositionDraft>(url + "/positions"),
    enabled: investment,
    refetchOnWindowFocus: false,
    staleTime: 0,
  });
  const result = preview?.result;
  function edit() {
    action.reset();
    setPreview(undefined);
  }
  const submitting = action.isPending;
  if (result?.applied)
    return (
      <section className="panel grid gap-4 p-6" role="status">
        <h2>{investment ? "Holdings updated" : "Transaction recorded"}</h2>
        <p className="muted">
          {account.name} · Balance{" "}
          {money(result.balanceAfter ?? (investment ? result.total : (account.currentBalance ?? 0)))}
        </p>
        <div className="row flex-wrap">
          <button className="btn" onClick={edit}>
            {investment ? "Edit holdings" : "Add another"}
          </button>
          <Link
            className="text-link"
            to={
              trade
                ? "/investments?tab=activity&account=" + account.id
                : (investment ? "/investments" : "/transactions") + "?account=" + account.id
            }
          >
            View {trade ? "activity" : investment ? "investments" : "transactions"} →
          </Link>
        </div>
      </section>
    );
  return (
    <section className="panel grid min-w-0 gap-5 p-5 sm:p-6">
      <div className="row flex-wrap">
        <h2>
          {trade ? "Record investment activity" : investment ? "Edit holdings and prices" : "Add transaction"}
        </h2>
        <button className="text-link" disabled={submitting} onClick={onBack}>
          <ArrowLeft size={14} />
          CSV import
        </button>
      </div>
      <fieldset disabled={submitting || !!preview} className="min-w-0 disabled:opacity-70">
        {trade ? (
          <TradeEntry preview={action.mutate} />
        ) : !investment ? (
          <TransactionEntry preview={action.mutate} />
        ) : draft.isError ? (
          <p role="alert" className="text-danger">
            {draft.error.message}
          </p>
        ) : !draft.data || draft.isFetching ? (
          <p className="muted">Loading positions…</p>
        ) : (
          <PositionEntry initial={draft.data} preview={action.mutate} />
        )}
      </fieldset>
      {action.error && (
        <p role="alert" className="text-danger">
          {action.error.message}
        </p>
      )}
      {preview && (
        <div className="grid gap-4 rounded-xl border bg-bg/60 p-4">
          <h2>Review changes</h2>
          {investment ? (
            <p>
              Replace {preview.result.replaced} existing positions with {preview.result.rows} rows. The new
              balance will be <strong>{money(preview.result.total)}</strong>.
            </p>
          ) : !preview.result.changes ? (
            <p className="text-alert">
              This entry already exists. If this is a separate entry, give it a unique reference.
            </p>
          ) : (
            <p className="break-words">
              {preview.result.preview[0].name} · {formatDate(preview.result.preview[0].date)} ·{" "}
              {money(Math.abs(Number(preview.result.total)))}{" "}
              {Number(preview.result.total) > 0 ? "out" : "in"}
              <br />
              {preview.result.balanceAfter !== undefined
                ? "New balance " + money(preview.result.balanceAfter)
                : "Balance will stay the same."}
            </p>
          )}
          <div className="row flex-wrap">
            <button className="btn" disabled={submitting} onClick={edit}>
              Edit
            </button>
            <button
              className="primary"
              disabled={submitting || !preview.result.changes}
              onClick={() => action.mutate({ ...preview.input, confirmation: preview.result.confirmation })}
            >
              {investment ? "Save holdings" : "Save transaction"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
type Preview = (input: ImportInput) => void;

function TradeEntry({ preview }: { preview: Preview }) {
  const [action, setAction] = useState("buy");
  const units = ["buy", "sell", "reinvest"].includes(action);
  const funding = ["deposit", "contribution", "withdrawal"].includes(action);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const input = new FormData(e.currentTarget);
        const fields = ["Date", "Action", "Symbol", "Quantity", "Price", "Amount", "ID"];
        preview({
          kind: "activity",
          csv: csv([fields, fields.map((field) => String(input.get(field) ?? "").trim())]),
        });
      }}
    >
      <p className="muted">
        Record a completed transaction from your statement. Use a deposit or contribution for new money and a
        withdrawal for cash taken out. Update holdings separately. Fin cannot place orders.
      </p>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <FormField label="Activity date">
          <input
            required
            className="input min-w-0"
            name="Date"
            type="date"
            max={currentDay()}
            defaultValue={currentDay()}
          />
        </FormField>
        <FormField label="Action">
          <select name="Action" className="input" value={action} onChange={(e) => setAction(e.target.value)}>
            {["buy", "sell", "dividend", "reinvest", "fee", "deposit", "contribution", "withdrawal"].map(
              (t) => (
                <option key={t} value={t}>
                  {categoryLabel(t)}
                </option>
              ),
            )}
          </select>
        </FormField>
        {!funding && (
          <FormField label="Activity ticker">
            <input className="input uppercase" name="Symbol" placeholder="VTI" maxLength={16} required />
          </FormField>
        )}
        <FormField label="Settlement amount ($)">
          <input className="input" name="Amount" inputMode="decimal" required placeholder="Positive amount" />
        </FormField>
        {units && (
          <>
            <FormField label="Shares">
              <input name="Quantity" required className="input" inputMode="decimal" />
            </FormField>
            <FormField label="Unit price (optional)">
              <input name="Price" className="input" inputMode="decimal" />
            </FormField>
          </>
        )}
      </div>
      <FormField label="Statement ID (optional)">
        <input className="input" name="ID" maxLength={160} />
      </FormField>
      <button className="primary">Review activity</button>
    </form>
  );
}

function TransactionEntry({ preview }: { preview: Preview }) {
  const [direction, setDirection] = useState("purchase");
  const credit = ["refund", "income", "transfer in", "card credit"].includes(direction);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const read = (key: string) => String(f.get(key) ?? "").trim();
        const category =
          direction === "income"
            ? "INCOME"
            : direction.startsWith("card")
              ? "CREDIT_CARD_PAYMENT"
              : direction.startsWith("transfer")
                ? direction.toUpperCase().replace(" ", "_")
                : read("category");
        preview({
          kind: "transactions",
          adjustBalance: f.get("adjust") === "on",
          csv: csv([
            ["Date", "Time", "Description", "Amount", "Category", "ID"],
            [
              read("date"),
              read("time"),
              read("name"),
              (credit ? "" : "-") + read("amount"),
              category,
              read("reference"),
            ],
          ]),
        });
      }}
    >
      <FormField label="Merchant or description">
        <input name="name" className="input" required maxLength={240} placeholder="Corner Cafe" />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Posted date">
          <input
            name="date"
            type="date"
            className="input min-w-0"
            required
            defaultValue={currentDay()}
            max={currentDay()}
          />
        </FormField>
        <FormField label="Purchase time (optional)">
          <input type="time" name="time" className="input min-w-0" />
        </FormField>
        <FormField label="Transaction type">
          <select className="input min-w-0" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="purchase">Purchase</option>
            <option value="refund">Refund</option>
            <option value="income">Income</option>
            <option value="transfer in">Transfer in</option>
            <option value="transfer out">Transfer out</option>
            <option value="card debit">Card payment sent</option>
            <option value="card credit">Card payment received</option>
          </select>
        </FormField>
        <FormField label="Amount ($)">
          <input
            name="amount"
            type="number"
            min="0.01"
            step="0.01"
            className="input min-w-0"
            inputMode="decimal"
            required
            placeholder="8.75"
          />
        </FormField>
        {["purchase", "refund"].includes(direction) && (
          <FormField label="Category">
            <select className="input min-w-0" name="category" required defaultValue="">
              <option value="" disabled>
                Choose a category
              </option>
              {BUDGETABLE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {categoryLabel(c)}
                </option>
              ))}
            </select>
          </FormField>
        )}
        <FormField label="Reference (optional)">
          <input name="reference" className="input" maxLength={160} placeholder="Statement entry ID" />
        </FormField>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="adjust" />
        Apply to the current balance
      </label>
      <p className="muted">
        Leave this unchecked if your statement balance already includes the entry. Use the statement ID to
        prevent duplicates on later imports.
      </p>
      <button className="primary">Review transaction</button>
    </form>
  );
}

const blank = (): PositionInput => ({
  symbol: "",
  type: "equity",
  name: "",
  price: "",
  quantity: "",
  basis: "",
  acquired: "",
});
function PositionEntry({ initial, preview }: { initial: PositionDraft; preview: Preview }) {
  const [rows, setRows] = useState(() => (initial.rows.length ? initial.rows : [blank()]));
  const [asOf, setAsOf] = useState(initial.asOf ?? currentDay());
  const [page, setPage] = useState(0);
  const size = 10;
  function change(index: number, field: keyof PositionInput, value: string) {
    setRows((old) =>
      old.map((r, i) => {
        if (
          i === index ||
          (["price", "name", "type"].includes(field) && !!old[index].symbol && r.symbol === old[index].symbol)
        )
          return { ...r, [field]: value };
        return r;
      }),
    );
  }
  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        preview({
          kind: "positions",
          asOf,
          revision: initial.revision,
          csv: csv([
            ["Symbol", "Name", "Type", "Quantity", "Price", "Cost Basis", "Acquired"],
            ...rows.map((r) => [r.symbol, r.name, r.type, r.quantity, r.price, r.basis, r.acquired]),
          ]),
        });
      }}
    >
      <p className="muted">
        Include the full account. Add a row for each tax lot and use total cost basis for that lot. Leave
        missing amounts blank. Price and name edits apply to every lot of a ticker.
      </p>
      {initial.mixedDates && (
        <p className="text-alert">
          These holdings have different price dates. Saving a complete snapshot will set all dates to the one
          below. To change only some prices, use Investments → Update prices.
        </p>
      )}
      <FormField label="Price date for all holdings">
        <input
          className="input"
          type="date"
          required
          value={asOf}
          max={currentDay()}
          onChange={(e) => setAsOf(e.target.value)}
        />
      </FormField>
      {rows.slice(page * size, (page + 1) * size).map((r, n) => {
        const i = page * size + n;
        const update = (field: keyof PositionInput) => (e: { target: { value: string } }) =>
          change(i, field, field === "symbol" ? e.target.value.trim().toUpperCase() : e.target.value);
        return (
          <div className="grid min-w-0 gap-3 rounded-xl border p-4" key={i}>
            <div className="row">
              <strong>Lot {i + 1}</strong>
              <button
                type="button"
                className="text-danger"
                disabled={rows.length === 1}
                aria-label={"Remove lot " + (i + 1)}
                onClick={() => {
                  setRows(rows.filter((_, j) => j !== i));
                  setPage(Math.min(page, Math.floor((rows.length - 2) / size)));
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <FormField label="Ticker">
                <input
                  className="input"
                  maxLength={16}
                  required
                  value={r.symbol}
                  onChange={update("symbol")}
                  placeholder="VTI"
                />
              </FormField>
              <FormField label="Security type">
                <select className="input" value={r.type} onChange={update("type")}>
                  {[...new Set(["equity", "etf", "mutual fund", "bond", "cash", "other", r.type])].map(
                    (v) => (
                      <option key={v} value={v}>
                        {v === "etf" ? "ETF" : categoryLabel(v)}
                      </option>
                    ),
                  )}
                </select>
              </FormField>
              <FormField label="Units">
                <input
                  className="input"
                  required
                  inputMode="decimal"
                  value={r.quantity}
                  onChange={update("quantity")}
                />
              </FormField>
              <FormField label="Price per unit ($)">
                <input
                  className="input"
                  required
                  inputMode="decimal"
                  value={r.price}
                  onChange={update("price")}
                />
              </FormField>
              <FormField label="Total cost basis ($)">
                <input
                  className="input"
                  inputMode="decimal"
                  value={r.basis}
                  onChange={update("basis")}
                  placeholder="Unknown"
                />
              </FormField>
              <FormField label="Date acquired">
                <input
                  className="input min-w-0"
                  type="date"
                  max={asOf}
                  value={r.acquired}
                  onChange={update("acquired")}
                />
              </FormField>
            </div>
            <FormField label="Security name (optional)">
              <input className="input" value={r.name} onChange={update("name")} maxLength={240} />
            </FormField>
          </div>
        );
      })}
      {rows.length > size && (
        <div className="row">
          <button type="button" className="btn" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          Page {page + 1} of {Math.ceil(rows.length / size)}
          <button
            className="btn"
            type="button"
            disabled={page * size + size >= rows.length}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      )}
      <div className="row flex-wrap">
        <button
          type="button"
          className="text-link"
          onClick={() => {
            setRows([...rows, blank()]);
            setPage(Math.floor(rows.length / size));
          }}
        >
          <Plus size={15} />
          Add lot
        </button>
        <button
          type="button"
          className="text-link"
          onClick={() => {
            setRows([...rows, { ...blank(), symbol: "CASH", name: "Cash", type: "cash", price: "1" }]);
            setPage(Math.floor(rows.length / size));
          }}
        >
          <Plus size={15} />
          Add cash
        </button>
        <button className="primary">Review holdings</button>
      </div>
    </form>
  );
}
