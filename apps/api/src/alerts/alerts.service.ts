import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  defaultAlerts,
  type AlertPreferences,
  type AlertsResponse,
  type FinancialAlert,
  type LiabilityDto,
  type BudgetDto,
  type RecurringStreamDto,
} from "@fin/shared";
import { z } from "zod";
import { today, plusDays } from "../calendar";
import { PrismaService } from "../prisma/prisma.service";
import { RecurringService } from "../recurring/recurring.service";
import { BudgetsService } from "../budgets/budgets.service";
import { LiabilitiesService } from "../liabilities/liabilities.service";

const D = Prisma.Decimal;
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const alertSchema = z
  .object({
    dueDays: z.int().min(0).max(60).nullable(),
    budgetPercent: z.int().min(1).max(500).nullable(),
    lowBalance: z
      .string()
      .regex(/^\d{1,12}(?:\.\d{1,2})?$/)
      .nullable(),
    priceDays: z.int().min(0).max(365).nullable(),
  })
  .strict();
type CheckData = {
  accounts: Array<{ id: string; name: string; currentBalance: Prisma.Decimal | null }>;
  prices: Array<{
    accountId: string;
    account: { name: string };
    institutionPriceAsOf: Date | null;
    security: { tickerSymbol: string | null; name: string | null };
  }>;
  debts: LiabilityDto[];
  bills: RecurringStreamDto[];
  budgets: BudgetDto[];
};
export function evaluateAlerts(day: string, prefs: AlertPreferences, data: CheckData): FinancialAlert[] {
  const output: FinancialAlert[] = [];
  if (prefs.lowBalance !== null) {
    for (const a of data.accounts) {
      if (a.currentBalance === null || a.currentBalance.gte(prefs.lowBalance)) continue;
      output.push({
        kind: "balance",
        priority: "attention",
        title: a.name,
        date: null,
        note: "Balance below " + usd.format(Number(prefs.lowBalance)),
        value: a.currentBalance.toString(),
        href: "/transactions?account=" + a.id,
      });
    }
  }
  if (prefs.dueDays !== null) {
    const last = plusDays(day, prefs.dueDays);
    for (const d of data.debts) {
      const date = d.nextPaymentDueDate;
      if (d.currency !== "USD") continue;
      const overdue = d.isOverdue === true;
      // A stale statement date alone cannot establish that a payment was missed.
      if (!overdue && (!date || date > last || date < day)) continue;
      if (!overdue && d.minimumPaymentAmount !== null && !new D(d.minimumPaymentAmount).gt(0)) continue;
      output.push({
        kind: "payment",
        priority: overdue || date === day ? "attention" : "upcoming",
        title: d.accountName,
        note: overdue ? "Reported overdue · check statement" : "Minimum due",
        date,
        value: d.minimumPaymentAmount,
        href: "/liabilities",
      });
    }
    for (const bill of data.bills) {
      const date = bill.predictedNextDate;
      if (bill.currency !== "USD" || !bill.isActive || !date || date < day || date > last) continue;
      output.push({
        kind: "recurring",
        priority: "upcoming",
        title: bill.merchantName ?? bill.description,
        note: "Estimated recurring payment",
        date,
        value: bill.expectedAmount ?? bill.lastAmount ?? bill.averageAmount,
        href: "/recurring",
      });
    }
  }
  if (prefs.budgetPercent !== null) {
    for (const b of data.budgets) {
      const limit = new D(b.monthlyLimit);
      if (
        b.currency !== "USD" ||
        !limit.gt(0) ||
        new D(b.spent).times(100).lt(limit.times(prefs.budgetPercent))
      )
        continue;
      output.push({
        kind: "budget",
        priority: new D(b.remaining).lt(0) ? "attention" : "upcoming",
        title: b.category
          .toLowerCase()
          .replaceAll("_", " ")
          .replace(/^./, (c) => c.toUpperCase()),
        note: Math.floor(b.percentUsed) + "% of " + usd.format(Number(b.monthlyLimit)) + " monthly limit",
        date: null,
        value: b.spent,
        href: "/budgets?month=" + day.slice(0, 7),
      });
    }
  }
  if (prefs.priceDays !== null) {
    const oldest = plusDays(day, -prefs.priceDays);
    const groups = new Map<string, { account: string; symbols: string[] }>();
    for (const h of data.prices) {
      const date = h.institutionPriceAsOf?.toISOString().slice(0, 10);
      if (date && date >= oldest) continue;
      const group = groups.get(h.accountId) ?? { account: h.account.name, symbols: [] };
      group.symbols.push(h.security.tickerSymbol || h.security.name || "Unknown");
      groups.set(h.accountId, group);
    }
    for (const [id, g] of groups) {
      g.symbols.sort();
      output.push({
        kind: "price",
        priority: "upcoming",
        title: g.account,
        note:
          "Price date missing or before " +
          oldest +
          " · " +
          g.symbols.slice(0, 4).join(", ") +
          (g.symbols.length > 4 ? " and " + (g.symbols.length - 4) + " more" : ""),
        date: null,
        value: null,
        href: "/investments?account=" + id,
      });
    }
  }
  return output.sort(
    (a, b) =>
      a.priority.localeCompare(b.priority) ||
      (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
      a.title.localeCompare(b.title),
  );
}

@Injectable()
export class AlertsService {
  constructor(
    private readonly db: PrismaService,
    private readonly debt: LiabilitiesService,
    private readonly recurring: RecurringService,
    private readonly budgets: BudgetsService,
  ) {}
  async save(userId: string, settings: unknown) {
    const result = alertSchema.safeParse(settings);
    if (!result.success) throw new BadRequestException("Check the alert limits and try again.");
    const alertPreferences = result.data;
    await this.db.profile.upsert({
      where: { id: userId },
      create: { id: userId, alertPreferences },
      update: { alertPreferences },
    });
    return alertPreferences;
  }
  async list(userId: string): Promise<AlertsResponse> {
    const date = today();
    const row = await this.db.profile.findUnique({
      where: { id: userId },
      select: { alertPreferences: true },
    });
    const preferences = alertSchema.safeParse(row?.alertPreferences).data ?? defaultAlerts;
    const [accounts, prices, debt, bills, budgets] = await Promise.all([
      preferences.lowBalance === null
        ? []
        : this.db.account.findMany({
            where: {
              item: { userId },
              type: "depository",
              currency: "USD",
              isHidden: false,
              currentBalance: { lt: preferences.lowBalance },
            },
            select: { id: true, name: true, currentBalance: true },
          }),
      preferences.priceDays === null
        ? []
        : this.db.holding.findMany({
            where: {
              account: { item: { userId }, isHidden: false, type: "investment", currency: "USD" },
              security: { isCashEquivalent: false },
              currency: "USD",
              OR: [
                { institutionPriceAsOf: null },
                { institutionPriceAsOf: { lt: new Date(plusDays(date, -preferences.priceDays)) } },
              ],
            },
            select: {
              accountId: true,
              account: { select: { name: true } },
              institutionPriceAsOf: true,
              security: { select: { tickerSymbol: true, name: true } },
            },
          }),
      preferences.dueDays === null ? undefined : this.debt.listLiabilities(userId),
      preferences.dueDays === null ? undefined : this.recurring.listRecurring(userId, { activeOnly: true }),
      preferences.budgetPercent === null ? undefined : this.budgets.list(userId, date.slice(0, 7)),
    ]);
    return {
      date,
      preferences,
      alerts: evaluateAlerts(date, preferences, {
        accounts,
        prices,
        debts: debt?.liabilities ?? [],
        bills: bills?.outflows ?? [],
        budgets: budgets?.budgets ?? [],
      }),
    };
  }
}
