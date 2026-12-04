import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { InlineHeaderView } from "@/components/adaptive-modal-sheet";
import { ModelBrowser, useModelBrowser } from "@/components/model-browser";
import { Button } from "@/components/ui/button";
import { useToast } from "@/contexts/toast-api-context";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { usePaneContext } from "@/panels/pane-context";
import { buildSelectableProviderSelectorProviders } from "@/provider-selection/provider-selection";
import { useWorkspaceFields } from "@/stores/session-store-hooks";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";

type Draft = Extract<WorkspaceTabTarget, { kind: "draft" }>;

export function DraftModelPicker({ target }: { target: Draft }) {
  const { serverId, workspaceId, retargetCurrentTab } = usePaneContext();
  const { t } = useTranslation();
  const toast = useToast();
  const workspaceDir = useWorkspaceFields(serverId, workspaceId, (w) => w.workspaceDirectory);
  const cwd = target.setup?.cwd || workspaceDir;
  const { entries, isLoading, error, refresh, isRefreshing } = useProvidersSnapshot(serverId, {
    cwd,
  });
  const providers = useMemo(() => buildSelectableProviderSelectorProviders(entries), [entries]);
  const browser = useModelBrowser({
    providers,
    serverId,
    selectedProvider: target.setup?.provider ?? "",
    selectedModel: target.setup?.model ?? "",
    isLoading,
    autoFocusSearch: false,
  });
  const retry = useCallback(
    (provider?: string) => {
      void refresh(provider ? [provider] : undefined).catch((err) => toast.error(String(err)));
    },
    [refresh, toast],
  );
  const retryAll = useCallback(() => retry(), [retry]);
  const select = useCallback(
    (provider: string, model: string) => {
      if (!cwd) return;
      const previous = target.setup;
      const sameProvider = previous?.provider === provider;
      retargetCurrentTab({
        kind: "draft",
        draftId: target.draftId,
        ...(target.independent && { independent: true }),
        setup: {
          cwd,
          provider,
          model,
          modeId: sameProvider ? previous.modeId : null,
          thinkingOptionId:
            sameProvider && previous.model === model ? previous.thinkingOptionId : null,
          featureValues: sameProvider ? previous.featureValues : {},
        },
      });
    },
    [cwd, target, retargetCurrentTab],
  );

  let content;
  if (isLoading || !cwd) {
    content = <Text style={styles.message}>{t("modelSelector.loading")}</Text>;
  } else if (!providers.length) {
    content = (
      <>
        <Text style={styles.message}>{error || t("modelSelector.noMatches")}</Text>
        <Button onPress={retryAll} loading={isRefreshing}>
          {t("modelSelector.retry")}
        </Button>
      </>
    );
  } else {
    content = (
      <ModelBrowser
        state={browser}
        onSelect={select}
        onRetryProvider={retry}
        isRetryingProvider={isRefreshing}
        scrolling="independent"
      />
    );
  }

  return (
    <View style={styles.picker} testID="workspace-draft-model-picker">
      <Text accessibilityRole="header" style={styles.title}>
        {t("modelSelector.selectModel")}
      </Text>
      <InlineHeaderView header={browser.header} />
      {content}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  picker: {
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    flexShrink: 1,
    padding: theme.spacing[4],
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.lg,
    paddingBottom: theme.spacing[2],
  },
  message: { color: theme.colors.foregroundMuted, padding: theme.spacing[2] },
}));
