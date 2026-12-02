import type { UsageWindow } from "./types";

export function quotaPeriod(window: UsageWindow) {
  if (/^(five[_-]hour|5h)$/.test(window.id) || window.shortLabel === "5h") return "5h";
  if (window.id === "weekly" || window.shortLabel === "wk" || window.shortLabel === "7d")
    return "7d";
  return null;
}

export function orderQuotaWindows(windows: readonly UsageWindow[]) {
  const priority = (window: UsageWindow) => {
    const period = quotaPeriod(window);
    if (period === "5h") return 0;
    return period === "7d" ? 1 : 2;
  };
  return [...windows].sort((a, b) => priority(a) - priority(b));
}

export function quotaResetTime(period: "5h" | "7d", reset: number, now: number, locale: string) {
  if (!Number.isFinite(reset)) return null;
  if (reset <= now) return { key: "conversationQuota.resetting" } as const;
  if (period === "5h") {
    const minutes = Math.ceil((reset - now) / 60_000);
    const time = Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0");
    return { key: "conversationQuota.resetAfter", time } as const;
  }
  const time = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(reset);
  return { key: "conversationQuota.resetAt", time } as const;
}
