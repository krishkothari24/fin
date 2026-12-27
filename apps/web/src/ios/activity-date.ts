import { currentDay, formatDate } from "@/lib/format";

export function activityDate(date: string) {
  const today = currentDay();
  if (date === today) return "Today";
  if (Date.parse(today) - Date.parse(date) === 86400000) return "Yesterday";
  if (date.slice(0, 4) !== today.slice(0, 4)) return formatDate(date);
  return new Date(date).toLocaleDateString(navigator.language, {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}
