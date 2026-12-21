import { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { SAMPLE_ID } from "./identity";
import { monthOf, plusDays, today } from "../calendar";

if (
  !process.env.FIN_LOCAL_DIR ||
  process.env.NODE_ENV === "production" ||
  new URL(process.env.DIRECT_URL!).hostname !== "127.0.0.1"
)
  throw Error("Sample seed requires the isolated local database.");
const db = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
const now = today();
const userId = SAMPLE_ID;
const usd = (cents: number) => new Prisma.Decimal(cents).div(100);
const when = (offset: number, day: number) => monthOf(now, offset) + "-" + String(day).padStart(2, "0");
const key = () => "sample-" + randomUUID();

async function seed(tx: Prisma.TransactionClient) {
  if (await tx.profile.findUnique({ where: { id: userId } })) return;
  await tx.profile.create({
    data: { id: userId, allocation: { VTI: 45, VXUS: 20, BND: 15, MSFT: 10, AMD: 5, CASH: 5 } },
  });
  async function institution(institutionName: string) {
    return tx.plaidItem.create({
      data: {
        userId,
        institutionName,
        source: "sample",
        plaidItemId: key(),
        accessTokenCiphertext: "",
        lastSyncedAt: new Date(),
      },
    });
  }
  const bank = await institution("Chase"),
    card = await institution("American Express"),
    broker = await institution("Fidelity");
  async function account(
    itemId: string,
    name: string,
    mask: string,
    type: string,
    subtype: string,
    balance: number,
    taxStatus?: string,
  ) {
    return tx.account.create({
      data: {
        itemId,
        name,
        mask,
        type,
        subtype,
        currentBalance: usd(balance),
        plaidAccountId: key(),
        taxStatus,
      },
    });
  }
  const checking = await account(bank.id, "Everyday checking", "6281", "depository", "checking", 864235);
  const savings = await account(bank.id, "High-yield savings", "9140", "depository", "savings", 2495084);
  const amex = await account(card.id, "Blue Cash", "1008", "credit", "credit card", 124697);
  const visa = await account(bank.id, "Sapphire Preferred", "0027", "credit", "credit card", 68322);
  const taxable = await account(
    broker.id,
    "Individual brokerage",
    "3790",
    "investment",
    "brokerage",
    0,
    "taxable",
  );
  const roth = await account(broker.id, "Roth IRA", "0285", "investment", "roth", 0, "retirement");
  const securities = new Map<string, string>();
  async function holding(
    a: typeof roth,
    symbol: string,
    name: string,
    type: string,
    price: number,
    lots: number[][],
  ) {
    if (!securities.has(symbol)) {
      const security = await tx.security.create({
        data: {
          ownerId: userId,
          plaidSecurityId: key(),
          tickerSymbol: symbol,
          name,
          type,
          isCashEquivalent: type === "cash",
        },
      });
      securities.set(symbol, security.id);
    }
    const securityId = securities.get(symbol)!;
    let units = 0,
      basis = 0;
    const taxLots = lots.map(([qty, cost, days]) => {
      units += qty;
      basis += cost;
      return {
        acquired: plusDays(now, -days),
        quantity: String(qty),
        basis: usd(cost).toString(),
        value: usd(price * qty).toString(),
        short: false,
      };
    });
    const value = usd(units * price);
    a.currentBalance = a.currentBalance!.plus(value);
    await tx.holding.create({
      data: {
        accountId: a.id,
        securityId,
        quantity: units,
        institutionPrice: usd(price),
        institutionPriceAsOf: new Date(now),
        institutionValue: value,
        costBasis: usd(basis),
        taxLots,
      },
    });
    if (type !== "cash")
      for (const lot of taxLots)
        await tx.investmentTransaction.create({
          data: {
            accountId: a.id,
            securityId,
            date: new Date(lot.acquired),
            type: "buy",
            subtype: "buy",
            name: "Buy " + symbol,
            quantity: lot.quantity,
            amount: lot.basis,
            price: new Prisma.Decimal(lot.basis).div(lot.quantity),
            plaidInvestmentTransactionId: key(),
          },
        });
  }
  await holding(taxable, "VTI", "Vanguard Total Stock Market", "etf", 32150, [
    [80, 1920000, 760],
    [20, 603200, 186],
  ]);
  await holding(taxable, "MSFT", "Microsoft", "equity", 46400, [[32, 1145600, 456]]);
  await holding(taxable, "AMD", "Advanced Micro Devices", "equity", 15150, [
    [25, 451250, 255],
    [10, 132000, 425],
  ]);
  await holding(taxable, "VXUS", "Vanguard Total International", "etf", 7050, [[120, 905400, 385]]);
  await holding(taxable, "CASH", "Settlement fund", "cash", 100, [[2714, 271400, 91]]);
  await holding(roth, "VTI", "Vanguard Total Stock Market", "etf", 32150, [[50, 1250000, 532]]);
  await holding(roth, "VXUS", "Vanguard Total International", "etf", 7050, [
    [78, 488000, 459],
    [2, 14100, 9],
  ]);
  await holding(roth, "BND", "Vanguard Total Bond Market", "etf", 7260, [[95, 704000, 150]]);
  for (const a of [taxable, roth])
    await tx.account.update({ where: { id: a.id }, data: { currentBalance: a.currentBalance } });
  const snapshots: Prisma.BalanceSnapshotCreateManyInput[] = [];
  for (const a of [checking, savings, amex, visa, taxable, roth]) {
    for (let d = 0; d < 400; d++) {
      const change =
        a.type === "investment"
          ? d * 0.00057 + 0.029 * Math.sin(d / 13) + 0.017 * Math.sin(d / 5) + 0.004 * Math.sin(d * 2.3)
          : a.type === "credit"
            ? 0.65 * Math.sin(d / 4.86)
            : d * 0.00083 + 0.035 * Math.sin(d / 8);
      snapshots.push({
        accountId: a.id,
        date: new Date(plusDays(now, -d)),
        current: a.currentBalance!.times(1 - change).toDecimalPlaces(2),
      });
    }
  }
  await tx.balanceSnapshot.createMany({ data: snapshots });
  const entries: Prisma.TransactionCreateManyInput[] = [];
  for (let i = -13; i <= 0; i++) {
    const add = (
      day: number,
      a: typeof checking,
      name: string,
      amount: number,
      pfcPrimary: string,
      time?: string,
    ) => {
      const date = when(i, day);
      if (date > now) return;
      entries.push({
        date: new Date(date),
        accountId: a.id,
        name,
        merchantName: name,
        amount: usd(amount),
        pfcPrimary,
        purchaseTime: time,
        plaidTransactionId: key(),
      });
    };
    const v = 13 + i;
    add(1, checking, "Northstar Payroll", -397525, "INCOME");
    add(15, checking, "Northstar Payroll", -397525, "INCOME");
    add(1, checking, "Maple Street Apartments", 212500, "RENT_AND_UTILITIES");
    add(2, checking, "Savings transfer", 90000, "TRANSFER_OUT");
    add(2, savings, "Savings transfer", -90000, "TRANSFER_IN");
    add(3, amex, "Trader Joe’s", 9280 + v * 60, "FOOD_AND_DRINK", "17:55");
    add(4, visa, "Netflix", 1799, "ENTERTAINMENT");
    add(5, amex, "Apple", 12900, "GENERAL_MERCHANDISE", "13:35");
    add(5, checking, "Amex card payment", 78950, "TRANSFER_OUT");
    add(5, amex, "Payment received", -78950, "TRANSFER_IN");
    add(6, checking, "Con Edison", 8700 + v * 311, "RENT_AND_UTILITIES");
    add(7, amex, "Sweetgreen", 1876, "FOOD_AND_DRINK", "12:12");
    add(8, visa, "Delta Air Lines", i % 3 === 0 ? 35780 : 18000, "TRAVEL");
    add(9, visa, "REI", 11950 + v * 230, "GENERAL_MERCHANDISE");
    add(10, amex, "Whole Foods Market", 7549 + v * 430, "FOOD_AND_DRINK", "18:24");
    add(11, amex, "Spotify", 1199, "ENTERTAINMENT");
    add(12, checking, "Verizon", 6500, "RENT_AND_UTILITIES");
    add(12, visa, "Uber", 2640 + v * 47, "TRANSPORTATION", "22:12");
    add(13, amex, "Blue Bottle Coffee", 685, "FOOD_AND_DRINK", "08:42");
    add(14, amex, "Bookshop.org", 3642, "GENERAL_MERCHANDISE", "16:50");
    add(15, visa, "Cava", 1850, "FOOD_AND_DRINK", "12:33");
    add(16, visa, "AMC Theatres", 4500, "ENTERTAINMENT");
    add(18, amex, "CVS Pharmacy", 2034, "MEDICAL");
    add(19, visa, "Amtrak", 10600, "TRAVEL");
    add(21, amex, "Trader Joe’s", 13098, "FOOD_AND_DRINK");
    add(23, checking, "Fidelity transfer", 135000, "TRANSFER_OUT");
    add(24, visa, "Shake Shack", 2818, "FOOD_AND_DRINK");
    add(27, amex, "Equinox", 22000, "PERSONAL_CARE");
    add(28, savings, "Interest", -6522 - v * 38, "INCOME");
    for (let d = 2; d < 28; d += 3) add(d, visa, "MTA", 580, "TRANSPORTATION", "09:02");
  }
  await tx.transaction.createMany({ data: entries });
  for (const [a, minimum, apr, days] of [
    [amex, 4100, 19.99, 5],
    [visa, 3500, 21.5, 12],
  ] as const)
    await tx.liability.create({
      data: {
        accountId: a.id,
        kind: "credit",
        minimumPaymentAmount: usd(minimum),
        nextPaymentDueDate: new Date(plusDays(now, days)),
        aprPercentage: apr,
        lastStatementBalance: a.currentBalance,
      },
    });
  for (const [a, description, amount, day] of [
    [checking, "Maple Street Apartments", 212500, 1],
    [visa, "Netflix", 1799, 4],
    [amex, "Spotify", 1199, 11],
    [checking, "Verizon", 6500, 12],
    [amex, "Equinox", 22000, 27],
  ] as const) {
    const m = when(0, day) > now ? -1 : 0;
    await tx.recurringStream.create({
      data: {
        accountId: a.id,
        plaidStreamId: key(),
        direction: "outflow",
        description,
        frequency: "MONTHLY",
        status: "MATURE",
        isActive: true,
        averageAmount: usd(amount),
        lastAmount: usd(amount),
        firstDate: new Date(when(-13, day)),
        lastDate: new Date(when(m, day)),
        predictedNextDate: new Date(when(m + 1, day)),
      },
    });
  }
  await tx.budget.createMany({
    data: Object.entries({
      FOOD_AND_DRINK: 650,
      GENERAL_MERCHANDISE: 300,
      TRAVEL: 350,
      TRANSPORTATION: 160,
      ENTERTAINMENT: 120,
    }).map(([category, monthlyLimit]) => ({ userId, category, monthlyLimit })),
  });
  await tx.goal.create({
    data: {
      userId,
      name: "Emergency fund",
      kind: "savings",
      linkedAccountId: savings.id,
      targetAmount: 30000,
      targetDate: new Date(when(7, 1)),
    },
  });
}
db.$transaction(seed, { timeout: 30000 }).finally(() => db.$disconnect());
