import { Link } from "react-router";
import {
  ArrowUpRight,
  Bell,
  CalendarDays,
  ChartSpline,
  CircleDollarSign,
  Landmark,
  RefreshCw,
} from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type AlertPreferences, defaultAlerts } from "@fin/shared";
import { api } from "@/lib/api";
import { useAlerts } from "@/lib/queries";
import { money, formatDate } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { FormField } from "@/components/ui/form-field";

const icon = {
  budget: CircleDollarSign,
  payment: CalendarDays,
  balance: Landmark,
  recurring: RefreshCw,
  price: ChartSpline,
};
export function AlertsTab() {
  const { data, error, isPending } = useAlerts();
  const client = useQueryClient();
  const { showToast } = useToast();
  const save = useMutation({
    mutationFn: (input: AlertPreferences) => api.put("/alerts/preferences", input),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["alerts"] });
      showToast("Alert settings saved");
    },
  });
  if (error)
    return (
      <div role="alert" className="text-danger">
        {error.message}
      </div>
    );
  if (isPending) return <div className="panel h-52 animate-pulse" />;
  const { preferences, alerts, date } = data;
  return (
    <div className="space-y-5">
      <section className="panel p-5">
        <h2 className="flex items-center gap-2">
          <Bell size={16} />
          Current alerts · {alerts.length}
        </h2>
        <p className="muted my-3">
          {formatDate(date)} · Based on visible USD accounts. Check current statements before making a
          payment. Predicted bills and debt minimums can overlap.
        </p>
        {!alerts.length && <p className="mt-4 text-text-secondary">No alerts under your current settings.</p>}
        <div className="max-h-[480px] overflow-y-auto">
          {alerts.map((a, index) => {
            const Icon = icon[a.kind];
            return (
              <Link to={a.href} className="row border-t py-3 pr-1 text-[13px] hover:text-accent" key={index}>
                <div className="flex min-w-0 items-center gap-3">
                  <Icon
                    size={17}
                    className={"shrink-0 " + (a.priority === "attention" ? "text-alert" : "text-accent")}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium">{a.title}</div>
                    <div className="muted [overflow-wrap:anywhere]">
                      {a.note}
                      {a.date && " · " + formatDate(a.date)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {a.value !== null && money(a.value)}
                  <ArrowUpRight size={14} className="shrink-0" />
                </div>
              </Link>
            );
          })}
        </div>
      </section>
      <section className="panel p-5">
        <h2>Alert settings</h2>
        <p className="muted mt-2">
          Leave a field blank to turn off that check. Alerts refresh when you open Fin or update your records.
          They stay in the app.
        </p>
        <form
          className="mt-4 grid gap-4"
          key={JSON.stringify(preferences)}
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const num = (name: string) => (fields.get(name) ? Number(fields.get(name)) : null);
            save.mutate({
              dueDays: num("dueDays"),
              budgetPercent: num("budgetPercent"),
              priceDays: num("priceDays"),
              lowBalance: String(fields.get("lowBalance") ?? "").trim() || null,
            });
          }}
        >
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label="Bills due within (days)">
              <input
                name="dueDays"
                className="input"
                type="number"
                min="0"
                max="60"
                placeholder="Off"
                defaultValue={preferences.dueDays ?? ""}
              />
            </FormField>
            <FormField label="Budget used (%)">
              <input
                name="budgetPercent"
                type="number"
                min="1"
                max="500"
                className="input"
                placeholder="Off"
                defaultValue={preferences.budgetPercent ?? ""}
              />
            </FormField>
            <FormField label="Bank balance below ($)">
              <input
                name="lowBalance"
                type="text"
                inputMode="decimal"
                pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                className="input"
                placeholder="Off"
                defaultValue={preferences.lowBalance ?? ""}
              />
            </FormField>
            <FormField label="Prices older than (days)">
              <input
                name="priceDays"
                type="number"
                min="0"
                max="365"
                className="input"
                placeholder="Off"
                defaultValue={preferences.priceDays ?? ""}
              />
            </FormField>
          </div>
          <p className="muted">
            The balance threshold applies separately to each checking or savings account. A due window of 0
            shows today’s payments and reported overdue items. Missing price dates also trigger the price
            check.
          </p>
          {save.error && (
            <p role="alert" className="text-danger">
              {save.error.message}
            </p>
          )}
          <div className="row flex-wrap">
            <button disabled={save.isPending} className="primary">
              Save alerts
            </button>
            <button
              disabled={save.isPending}
              type="button"
              className="btn"
              onClick={() => save.mutate(defaultAlerts)}
            >
              Restore defaults
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
