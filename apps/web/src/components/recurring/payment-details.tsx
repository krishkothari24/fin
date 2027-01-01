import type { FormEvent } from "react";
import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import {
  PAYMENT_FREQUENCIES,
  type PaymentCorrection,
  type PaymentHistory,
  type UpcomingPayment,
} from "@fin/shared";
import { Modal } from "@/components/ui/dialog";
import { PhoneSheet } from "@/ios/sheet";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import { formatDate, formatMoney, frequencyName } from "@/lib/format";

const phone = import.meta.env.MODE === "ios";

export function PaymentDetails({
  payment,
  onClose,
}: {
  payment: UpcomingPayment;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [allCharges, setAllCharges] = useState(false);
  const path = `/recurring/payments/${payment.accountId}/${payment.key}`;
  const history = useQuery({
    queryKey: ["recurring", "charges", payment.accountId, payment.key],
    queryFn: () => api.get<PaymentHistory>(path + "/charges"),
  });
  const client = useQueryClient();
  const { showToast } = useToast();
  const corrected = payment.correction ?? {};
  const save = useMutation({
    mutationFn: (settings: PaymentCorrection) => api.put<void>(path, settings),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["recurring"] });
      showToast("Payment updated");
      onClose();
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const amount = String(fields.get("amount") ?? "");
    const nextDate = String(fields.get("nextDate") ?? "");
    const kind = String(fields.get("kind") ?? "") as PaymentCorrection["kind"];
    const frequency = String(
      fields.get("frequency") ?? "",
    ) as PaymentCorrection["frequency"];
    save.mutate({
      name: name || undefined,
      amount: amount || undefined,
      nextDate: nextDate || undefined,
      kind: kind || undefined,
      frequency: frequency || undefined,
      hidden: fields.has("hidden") || undefined,
      paidDate: corrected.paidDate,
    });
  }

  const charges = history.data?.charges ?? [];
  const content = (
    <>
      {editing ? (
        <form onSubmit={submit} className="grid gap-4 text-[13px]">
          <label className="grid gap-1.5">
            Display name
            <input
              name="name"
              className="input w-full"
              maxLength={100}
              placeholder={payment.name}
              defaultValue={corrected.name}
            />
          </label>
          {payment.source === "detected" && (
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1.5">
                Type
                <select
                  name="kind"
                  className="input min-w-0"
                  defaultValue={corrected.kind ?? ""}
                >
                  <option value="">Automatic</option>
                  <option value="bill">Bill</option>
                  <option value="subscription">Subscription</option>
                  <option value="unclassified">Needs classification</option>
                </select>
              </label>
              <label className="grid gap-1.5">
                Frequency
                <select
                  name="frequency"
                  className="input min-w-0"
                  defaultValue={corrected.frequency ?? ""}
                >
                  <option value="">Automatic</option>
                  {PAYMENT_FREQUENCIES.map((frequency) => (
                    <option key={frequency} value={frequency}>
                      {frequencyName[frequency]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1.5">
              Amount {payment.currency && `(${payment.currency})`}
              <input
                name="amount"
                className="input min-w-0"
                inputMode="decimal"
                pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                placeholder={payment.amount ?? "Automatic"}
                defaultValue={corrected.amount}
              />
            </label>
            <label className="grid gap-1.5">
              Next due date
              <input
                name="nextDate"
                type="date"
                className="input min-w-0"
                min="1900-01-01"
                max="2099-12-31"
                defaultValue={corrected.nextDate}
              />
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="hidden"
              className="accent-accent"
              defaultChecked={corrected.hidden}
            />
            Hide this payment from upcoming totals
          </label>
          <p className="text-text-muted">
            Blank fields follow the detected values. Changes apply to this
            schedule.
          </p>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {payment.correction && (
              <button
                type="button"
                disabled={save.isPending}
                className="mr-auto text-link"
                onClick={() => save.mutate({})}
              >
                Reset corrections
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => setEditing(false)}
            >
              Back
            </button>
            <button type="submit" className="primary" disabled={save.isPending}>
              Save corrections
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-bg px-3.5 py-3">
            <div>
              <p className="text-[12px] text-text-muted">
                {payment.source === "liability" &&
                corrected.amount === undefined
                  ? "Reported minimum"
                  : "Expected payment"}
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums">
                {payment.amount === null
                  ? "Amount unknown"
                  : formatMoney(payment.amount, payment.currency)}
              </p>
            </div>
            <div className="text-right text-[12px] text-text-muted">
              {payment.nextDate ? (
                <time dateTime={payment.nextDate}>
                  {formatDate(payment.nextDate)}
                </time>
              ) : (
                "No upcoming date"
              )}
              {payment.source === "detected" && (
                <p>{frequencyName[payment.frequency]}</p>
              )}
            </div>
          </div>
          <h3 className="text-sm font-semibold">
            {payment.source === "liability"
              ? "Payment history"
              : "Charge history"}
          </h3>
          {history.data?.match === "merchant" && (
            <p className="mt-1 text-[12px] text-text-muted">
              Possible matches from this account’s posted transactions.
            </p>
          )}
          {history.isPending ? (
            <p role="status" className="my-3 text-sm text-text-muted">
              Loading charges…
            </p>
          ) : history.isError ? (
            <button
              type="button"
              className="my-3 text-link text-sm"
              onClick={() => void history.refetch()}
            >
              Couldn’t load charges. Try again
            </button>
          ) : !charges.length ? (
            <p className="my-3 text-sm text-text-muted">
              No matching charges saved for this payment.
            </p>
          ) : (
            <>
              <ul
                className={
                  "mt-2 divide-y divide-border-subtle " +
                  (phone ? "" : "max-h-56 overflow-y-auto")
                }
              >
                {(phone && !allCharges ? charges.slice(0, 3) : charges).map(
                  (charge) => {
                    const content = (
                      <>
                        <span className="min-w-0">
                          <span className="block truncate">{charge.name}</span>
                          <time
                            className="block text-[11px] text-text-muted"
                            dateTime={charge.date}
                          >
                            {formatDate(charge.date)}
                          </time>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                          {formatMoney(charge.amount, charge.currency)}
                          {charge.id && <ArrowUpRight size={13} aria-hidden />}
                        </span>
                      </>
                    );
                    return (
                      <li key={charge.id ?? charge.date}>
                        {charge.id ? (
                          <Link
                            onClick={onClose}
                            to={`/transactions?id=${charge.id}`}
                            className="flex items-center justify-between gap-3 rounded-md px-1 py-2 text-[13px] hover:text-link"
                          >
                            {content}
                          </Link>
                        ) : (
                          <div className="flex items-center justify-between gap-3 px-1 py-2 text-[13px]">
                            {content}
                          </div>
                        )}
                      </li>
                    );
                  },
                )}
              </ul>
              {phone && charges.length > 3 && (
                <button
                  type="button"
                  className="text-link min-h-11 text-sm"
                  aria-expanded={allCharges}
                  onClick={() => setAllCharges(!allCharges)}
                >
                  {allCharges
                    ? "Show recent charges"
                    : "All charges (" + charges.length + ")"}
                </button>
              )}
            </>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            {corrected.paidDate ? (
              <button
                type="button"
                className="btn"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({ ...corrected, paidDate: undefined })
                }
              >
                Undo paid mark
              </button>
            ) : null}
            {payment.nextDate && payment.active && (
              <button
                type="button"
                className="btn"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({ ...corrected, paidDate: payment.nextDate! })
                }
              >
                {phone ? "Mark paid" : "Mark due date paid"}
              </button>
            )}
            <button
              type="button"
              className="primary"
              onClick={() => setEditing(true)}
            >
              {phone ? "Edit schedule" : "Correct detection"}
            </button>
          </div>
        </>
      )}
      {save.isError && (
        <p className="mt-3 text-[13px] text-danger" role="alert">
          {save.error.message}
        </p>
      )}
    </>
  );
  if (phone) {
    const dismiss = () => {
      if (save.isPending) return;
      if (editing) setEditing(false);
      else onClose();
    };
    return (
      <Dialog.Root open onOpenChange={(open) => !open && dismiss()}>
        <PhoneSheet
          key={editing ? "edit" : "history"}
          title={editing ? "Edit schedule" : payment.name}
          closeLabel={
            editing ? "Close schedule editor" : "Close payment details"
          }
          dismiss={dismiss}
        >
          <p className="mb-3 text-sm text-text-muted">
            {editing ? payment.name + " · " : ""}
            {payment.accountName}
          </p>
          {content}
        </PhoneSheet>
      </Dialog.Root>
    );
  }
  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={payment.name}
      description={payment.accountName}
    >
      {content}
    </Modal>
  );
}
