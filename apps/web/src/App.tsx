import { lazy, Suspense } from "react";
const AskRoute = lazy(() => import("@/routes/ask").then((m) => ({ default: m.AskRoute })));
const ImportRoute = lazy(() => import("@/routes/import").then((m) => ({ default: m.ImportRoute })));
import { isLocal } from "@/lib/local";
import { LocalLogin } from "@/routes/local-login";
import { MemoryRouter, BrowserRouter, Routes, Route, Link } from "react-router";
const SignInRoute = lazy(() => import("@/routes/sign-in").then((m) => ({ default: m.SignInRoute })));
import { AppShell } from "@/routes/app-shell";
const DashboardRoute = import.meta.env.MODE === "ios"
  ? lazy(() => import("@/ios/home"))
  : lazy(() => import("@/routes/dashboard").then((m) => ({ default: m.DashboardRoute })));
const AccountsRoute = lazy(() => import("@/routes/accounts").then((m) => ({ default: m.AccountsRoute })));
const TransactionsRoute = import.meta.env.MODE === "ios" ? lazy(() => import("@/ios/activity")) : lazy(() =>
  import("@/routes/transactions").then((m) => ({ default: m.TransactionsRoute })),
);
const InvestmentsRoute = lazy(() =>
  import("@/routes/investments").then((m) => ({ default: m.InvestmentsRoute })),
);
const SettingsRoute = lazy(() => import("@/routes/settings").then((m) => ({ default: m.SettingsRoute })));
const ReportRoute = lazy(() =>
  import("@/routes/monthly-report").then((m) => ({ default: m.MonthlyReportRoute })),
);
const MonthlyCloseRoute = lazy(() => import("@/routes/monthly-close").then((m) => ({ default: m.MonthlyCloseRoute })));
const NetWorthRoute = lazy(() => import("@/routes/net-worth").then((m) => ({ default: m.NetWorthRoute })));
const SpendingRoute = lazy(() => import("@/routes/spending").then((m) => ({ default: m.SpendingRoute })));
const AdminSpendingRoute = lazy(() => import("@/ios/admin-spending"));
const CashFlowRoute = lazy(() => import("@/routes/cash-flow").then((m) => ({ default: m.CashFlowRoute })));
const CashForecastRoute = lazy(() => import("@/routes/cash-forecast").then((m) => ({ default: m.CashForecastRoute })));
const LiabilitiesRoute = lazy(() =>
  import("@/routes/liabilities").then((m) => ({ default: m.LiabilitiesRoute })),
);
const RecurringRoute = lazy(() => import("@/routes/recurring").then((m) => ({ default: m.RecurringRoute })));
const ManualAssetsRoute = lazy(() =>
  import("@/routes/manual-assets").then((m) => ({ default: m.ManualAssetsRoute })),
);
const BudgetsRoute = lazy(() => import("@/routes/budgets").then((m) => ({ default: m.BudgetsRoute })));
const GoalsRoute = lazy(() => import("@/routes/goals").then((m) => ({ default: m.GoalsRoute })));

const PlaidCallback = lazy(() => import("@/routes/plaid-callback"));

function App() {
  const Router = import.meta.env.MODE === "ios" ? MemoryRouter : BrowserRouter;
  return (
    <Router>
      <Suspense
        fallback={
          <div className="p-8 text-text-muted" role="status">
            Opening Fin…
          </div>
        }
      >
        <Routes>
          {import.meta.env.MODE !== "ios" && <Route path="/sign-in" element={isLocal ? <LocalLogin /> : <SignInRoute />} />}
          <Route element={<AppShell />}>
            {!isLocal && <Route path="/plaid/callback" element={<PlaidCallback />} />}
            <Route path="/" element={<DashboardRoute />} />
            <Route path="/ask" element={<AskRoute />} />
            <Route path="/import" element={<ImportRoute />} />
            <Route path="/accounts" element={<AccountsRoute />} />
            <Route path="/transactions" element={<TransactionsRoute />} />
            <Route path="/investments" element={<InvestmentsRoute />} />
            <Route path="/report" element={<ReportRoute />} />
            <Route path="/monthly-close" element={<MonthlyCloseRoute />} />
            <Route path="/net-worth" element={<NetWorthRoute />} />
            <Route path="/spending" element={<SpendingRoute />} />
            {import.meta.env.MODE === "ios" && <Route path="/admin/spending" element={<AdminSpendingRoute />} />}
            <Route path="/cash-flow" element={<CashFlowRoute />} />
            <Route path="/cash-forecast" element={<CashForecastRoute />} />
            <Route path="/liabilities" element={<LiabilitiesRoute />} />
            <Route path="/recurring" element={<RecurringRoute />} />
            <Route path="/manual-assets" element={<ManualAssetsRoute />} />
            <Route path="/budgets" element={<BudgetsRoute />} />
            <Route path="/goals" element={<GoalsRoute />} />
            <Route path="/settings" element={<SettingsRoute />} />
            <Route
              path="*"
              element={
                <div className="panel p-6">
                  <h1>Page unavailable</h1>
                  <Link className="text-link mt-3" to="/">
                    Back to overview →
                  </Link>
                </div>
              }
            />
          </Route>
        </Routes>
      </Suspense>
    </Router>
  );
}

export default App;
