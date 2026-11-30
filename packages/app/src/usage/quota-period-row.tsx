import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { subscribeToRelativeTimeTick } from "@/utils/relative-time-ticker";
import { quotaResetTime } from "./conversation-quota";
import { formatPct } from "./format";
import { UsageMeter } from "./meter";
import { displayPercent } from "./model";
import type { UsageDisplayAs } from "./preferences";
import type { UsageWindow } from "./types";

export function QuotaPeriodRow({
  period,
  window,
  displayAs,
}: {
  period: "5h" | "7d";
  window: UsageWindow;
  displayAs: UsageDisplayAs;
}) {
  const { t, i18n } = useTranslation();
  const [now, setNow] = useState(Date.now);
  const reset = Date.parse(window.resetsAt ?? "");
  useEffect(() => {
    if (!Number.isFinite(reset)) return;
    setNow(Date.now());
    return subscribeToRelativeTimeTick("minute", () => setNow(Date.now()));
  }, [reset]);
  const percent = displayPercent(window, displayAs);
  if (percent == null || !Number.isFinite(percent)) return null;
  const formatted = formatPct(percent);
  const remaining = displayAs === "remaining";
  const resetTime = quotaResetTime(period, reset, now, i18n.language);
  return (
    <View style={styles.row}>
      <View style={styles.heading}>
        <Text style={styles.badge}>{period}</Text>
        <Text
          style={styles.percent}
          accessibilityLabel={t(
            remaining ? "conversationQuota.remaining" : "conversationQuota.used",
            { percent: formatted },
          )}
        >
          {remaining ? t("conversationQuota.remaining", { percent: formatted }) : formatted}
        </Text>
        {resetTime && (
          <Text style={styles.reset}>{t(resetTime.key, { time: resetTime.time })}</Text>
        )}
      </View>
      <UsageMeter percent={percent} tone="foreground" />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: { gap: theme.spacing[1], paddingVertical: theme.spacing[1] },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[1.5],
  },
  badge: {
    color: theme.colors.foreground,
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.base,
    paddingHorizontal: theme.spacing[1.5],
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.semibold,
    overflow: "hidden",
  },
  percent: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.bold,
    fontVariant: ["tabular-nums"],
  },
  reset: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    marginLeft: "auto",
    flexShrink: 1,
    textAlign: "right",
  },
}));
