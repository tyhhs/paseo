import { describe, expect, it } from "vitest";
import { orderQuotaWindows, quotaPeriod, quotaResetTime } from "./conversation-quota";
const week = { id: "weekly", label: "Weekly" };
const session = { id: "five_hour", label: "Session" };
describe("quota periods in context window details", () => {
  it("orders only reported periods and keeps unknown or feature limits distinct", () => {
    const other = { id: "unknown_primary", label: "Primary limit" };
    expect(orderQuotaWindows([week, other, session])).toEqual([session, week, other]);
    expect(orderQuotaWindows([week])).toEqual([week]);
    expect(quotaPeriod(other)).toBeNull();
    expect(
      quotaPeriod({
        id: "code_review:five_hour",
        label: "Code review · 5h",
        shortLabel: "Code review 5h",
      }),
    ).toBeNull();
  });
  it("formats short resets as a countdown and weekly resets in local time", () => {
    const reset = new Date(2026, 10, 26, 15, 2).getTime();
    expect(quotaResetTime("5h", reset, reset - 9 * 60000, "zh-CN")?.time).toBe("0:09");
    expect(quotaResetTime("7d", reset, reset - 60000, "zh-CN")?.time).toMatch(/周四.*15:02/);
    expect(quotaResetTime("5h", reset, reset, "en")?.key).toBe("conversationQuota.resetting");
    expect(quotaResetTime("5h", NaN, reset, "en")).toBeNull();
  });
});
