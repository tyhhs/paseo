import { useCallback } from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { UsageCard } from "./card";
import { useTranslation } from "react-i18next";
import { useUsageDisplay } from "./display";
import { useAgentUsage, useRetryAgentUsage } from "./queries";
import type { UsageReportEntry } from "./types";

/**
 * The usage of the account an agent runs under, for its context window details: one card per
 * report as it streams in, without pins. Nothing on hosts that cannot report usage, or for an
 * agent with no account to report.
 */
export function AgentUsage({
  serverId,
  agentId,
  refreshable,
}: {
  serverId: string;
  agentId: string;
  /** Whether each card has a Refresh button; a surface that cannot be pressed hides it. */
  refreshable: boolean;
}) {
  const { t } = useTranslation();
  const view = useAgentUsage(serverId, agentId, { poll: true });
  const retry = useRetryAgentUsage(serverId, agentId);
  const { mutate } = retry;
  const handleRetry = useCallback(() => mutate(), [mutate]);
  if (view.kind === "none") return null;
  let content;
  if (view.kind === "ready") {
    content = (
      <AgentUsageCards
        serverId={serverId}
        agentId={agentId}
        reports={view.reports}
        refreshable={refreshable}
      />
    );
  } else if (view.kind === "error" && refreshable) {
    content = (
      <>
        <Text style={styles.message}>{view.message}</Text>
        <Pressable accessibilityRole="button" disabled={retry.isPending} onPress={handleRetry}>
          <Text style={styles.message}>
            {t(retry.isPending ? "conversationQuota.loading" : "conversationQuota.retry")}
          </Text>
        </Pressable>
      </>
    );
  } else {
    content = (
      <Text style={styles.message}>
        {view.kind === "loading" ? t("conversationQuota.loading") : view.message}
      </Text>
    );
  }
  return (
    <>
      <View style={styles.divider} />
      {content}
    </>
  );
}

function AgentUsageCards({
  serverId,
  agentId,
  reports,
  refreshable,
}: {
  serverId: string;
  agentId: string;
  reports: readonly UsageReportEntry[];
  refreshable: boolean;
}) {
  const { display } = useUsageDisplay(reports);
  return reports.map((entry) => (
    <UsageCard
      key={entry.id}
      serverId={serverId}
      agentId={agentId}
      entry={entry}
      display={display}
      compact
      pinnable={false}
      refreshable={refreshable}
    />
  ));
}

const styles = StyleSheet.create((theme) => ({
  divider: { height: 1, backgroundColor: theme.colors.borderAccent },
  message: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
}));
