import { useEffect, useState } from "react";
import { holdingTotals, type InvestmentTransactionDto } from "@fin/shared";
import { FormField } from "@/components/ui/form-field";
import { formatDate, formatMoney, money, signedTransactionAmount } from "@/lib/format";
import { ledger, workspaceError, type LedgerPortfolio, type PortfolioHolding } from "./ledger";

export function Investments({ revision }: { revision: object }) {
  const [portfolio, setPortfolio] = useState<LedgerPortfolio>();
  const [error, setError] = useState("");
  const [accountId, setAccountId] = useState("");
  const [tab, setTab] = useState<"holdings" | "activity">("holdings");
  useEffect(() => {
    let active = true;
    void ledger.portfolio().then(
      (data) => { if (active) { setPortfolio(data); setError(""); } },
      (failure: unknown) => { if (active) setError(workspaceError(failure)); },
    );
    return () => { active = false; };
  }, [revision]);

  return (
    <section className="ios-section" aria-labelledby="ios-investments-title">
      <h2 id="ios-investments-title">Investments</h2>
      {error ? <p className="ios-error" role="alert">{error}</p> : !portfolio ? (
        <p role="status">Loading investments…</p>
      ) : !portfolio.accounts.length ? (
        <p>Sync a brokerage account connected in Fin on your Mac to see it here.</p>
      ) : (
        <>
          <FormField label="Brokerage account">
            <select className="input" aria-label="Brokerage account" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              <option value="">All brokerage accounts</option>
              {portfolio.accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </FormField>
          <div className="ios-actions" aria-label="Investment views">
            <button className={tab === "holdings" ? "primary" : "btn"} type="button" aria-pressed={tab === "holdings"} onClick={() => setTab("holdings")}>
              Holdings
            </button>
            <button className={tab === "activity" ? "primary" : "btn"} type="button" aria-pressed={tab === "activity"} onClick={() => setTab("activity")}>
              Activity
            </button>
          </div>
          {tab === "holdings" ? <Holdings portfolio={portfolio} accountId={accountId} /> : (
            <Activity key={accountId} accountId={accountId} revision={revision} />
          )}
        </>
      )}
    </section>
  );
}

function Holdings({ portfolio, accountId }: { portfolio: LedgerPortfolio; accountId: string }) {
  const holdings = portfolio.holdings
    .filter((row) => !accountId || row.accountId === accountId)
    .sort((a, b) => Number(b.value ?? "-Infinity") - Number(a.value ?? "-Infinity"));
  const totals = holdingTotals(holdings);
  const accountNames = new Map(portfolio.accounts.map((account) => [account.id, account.name]));
  return (
    <>
      <dl className="ios-list ios-cash-totals">
        <div><dt>Holdings value</dt><dd>{money(totals.value)}</dd></div>
        <div><dt>Cost basis</dt><dd>{money(totals.costBasis)}</dd></div>
        <div><dt>Unrealized gain or loss</dt><dd>{money(totals.gainLoss)}</dd></div>
      </dl>
      {totals.unknownBasis > 0 && <p>{totals.unknownBasis} {totals.unknownBasis === 1 ? "position" : "positions"} without a cost basis.</p>}
      {totals.excluded > 0 && <p>{totals.excluded} {totals.excluded === 1 ? "position" : "positions"} excluded from USD totals.</p>}
      {holdings.length === 0 ? <p>No holdings in this account.</p> : (
        <ul className="ios-section ios-list">
          {holdings.map((row) => <Position key={row.accountId + "/" + row.id} row={row} account={accountNames.get(row.accountId)} />)}
        </ul>
      )}
    </>
  );
}

function amount(value: string | null, currency: string | null) {
  return value == null ? "—" : formatMoney(value, currency ?? null);
}

function Position({ row, account }: { row: PortfolioHolding; account?: string }) {
  const { security, currency, value, costBasis, quantity, institutionPrice, priceDate, taxLots } = row;
  return (
    <li className="ios-editable-row">
      <details>
        <summary className="ios-activity-entry">
          <span>
            <strong>{security.tickerSymbol ?? security.name ?? "Unidentified security"}</strong>
            <span className="ios-investment-account">{account}</span>
          </span>
          <strong>{amount(value, currency)}</strong>
        </summary>
        <div className="ios-investment-details">
          <dl className="ios-cash-totals">
            <div><dt>Quantity</dt><dd>{quantity ?? "—"}</dd></div>
            <div><dt>Price {priceDate && <time dateTime={priceDate}>{formatDate(priceDate)}</time>}</dt><dd>{amount(institutionPrice, currency)}</dd></div>
            <div><dt>Cost basis</dt><dd>{amount(costBasis, currency)}</dd></div>
          </dl>
          {taxLots.length > 0 && (
            <>
              <h3>Tax lots</h3>
              <ul className="ios-list">
                {taxLots.map((lot, index) => (
                  <li key={index}>
                    <span>{lot.acquired ? formatDate(lot.acquired) : "Acquisition date unavailable"}{lot.short ? " · Short" : ""}</span>
                    <span>Basis {amount(lot.basis, currency)}</span>
                    {lot.quantity != null && <span>Quantity {lot.quantity}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </details>
    </li>
  );
}

function Activity({ accountId, revision }: { accountId: string; revision: object }) {
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ transactions: InvestmentTransactionDto[]; hasMore: boolean }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void ledger.investmentActivity({ accountId: accountId || undefined, offset }).then(
      (data) => { if (active) { setResult(data); setError(""); } },
      (failure: unknown) => { if (active) setError(workspaceError(failure)); },
    );
    return () => { active = false; };
  }, [accountId, offset, revision]);

  function page(next: number) {
    setResult(undefined);
    setOffset(next);
  }

  if (error) return <p className="ios-error" role="alert">{error}</p>;
  if (!result) return <p role="status">Loading investment activity…</p>;
  return (
    <>
      {result.transactions.length > 0 ? (
        <ul className="ios-list">
          {result.transactions.map((row) => (
            <li key={row.accountId + "/" + row.id}>
              <span>
                {row.security?.tickerSymbol ? row.security.tickerSymbol + " · " : ""}{row.name}
                <time dateTime={row.date}>{formatDate(row.date)} · {row.subtype ?? row.type}</time>
              </span>
              <strong>{row.amount == null ? "—" : signedTransactionAmount(row.amount, row.currency ?? null).text}</strong>
            </li>
          ))}
        </ul>
      ) : <p>No investment activity in this view.</p>}
      {(offset > 0 || result.hasMore) && (
        <div className="ios-actions">
          <button className="btn" type="button" disabled={offset === 0} onClick={() => page(offset - 25)}>Newer</button>
          <button className="btn" type="button" disabled={!result.hasMore} onClick={() => page(offset + 25)}>Older</button>
        </div>
      )}
    </>
  );
}
