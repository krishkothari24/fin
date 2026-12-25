import {
  Banknote,
  Bus,
  CircleHelp,
  Clapperboard,
  CreditCard,
  HandCoins,
  HeartPulse,
  House,
  Landmark,
  Package,
  Plane,
  Receipt,
  ShoppingBag,
  Sparkles,
  Utensils,
  Wallet,
  Wrench,
  ArrowLeftRight,
  type LucideIcon,
} from "lucide-react";

const styles: Record<string, [string, string, LucideIcon]> = {
  RENT_AND_UTILITIES: ["Rent & utilities", "#5886e5", House],
  FOOD_AND_DRINK: ["Food & drink", "#ef8d44", Utensils],
  GENERAL_MERCHANDISE: ["Shopping", "#db699e", ShoppingBag],
  TRAVEL: ["Travel", "#9a71d9", Plane],
  ENTERTAINMENT: ["Entertainment", "#e0a530", Clapperboard],
  TRANSPORTATION: ["Transportation", "#3ea8ba", Bus],
  MEDICAL: ["Medical", "#db6267", HeartPulse],
  PERSONAL_CARE: ["Personal care", "#c987bf", Sparkles],
  LOAN_PAYMENTS: ["Loan payments", "#6272c5", Landmark],
  BANK_FEES: ["Bank fees", "#a77559", Receipt],
  HOME_IMPROVEMENT: ["Home improvement", "#56997e", Wrench],
  GENERAL_SERVICES: ["Services", "#6f87a6", Package],
  GOVERNMENT_AND_NON_PROFIT: ["Government & nonprofits", "#927b68", HandCoins],
  INCOME: ["Income", "#0b9e81", Banknote],
  TRANSFER_IN: ["Transfer in", "#718196", ArrowLeftRight],
  TRANSFER_OUT: ["Transfer out", "#718196", ArrowLeftRight],
  CREDIT_CARD_PAYMENT: ["Card payment", "#718196", CreditCard],
  UNCATEGORIZED: ["Uncategorized", "#738391", CircleHelp],
};

export function categoryLabel(key: string) {
  if (Object.hasOwn(styles, key)) return styles[key][0];
  const words = key.toLowerCase().replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function categoryStyle(key: string) {
  const [, color, Icon] = Object.hasOwn(styles, key) ? styles[key] : (["", "#7c8e9d", Wallet] as const);
  return { label: categoryLabel(key), color, Icon };
}
