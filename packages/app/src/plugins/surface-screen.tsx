import { useTranslation } from "react-i18next";
import { router, useLocalSearchParams } from "expo-router";
import type { PluginScreenParams, PluginScreenProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { X } from "lucide-react-native";
import { useCallback, useMemo, useState, useSyncExternalStore, type ComponentType } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AddProjectFlow } from "@/components/add-project-flow";
import { HeaderIconBadge } from "@/components/headers/header-icon-badge";
import { HeaderToggleButton } from "@/components/headers/header-toggle-button";
import { CompactHeader } from "@/components/headers/compact-header";
import { ScreenHeader } from "@/components/headers/screen-header";
import { ScreenTitle } from "@/components/headers/screen-title";
import { HostFilter } from "@/components/hosts/host-filter";

import { useIsCompactFormFactor } from "@/constants/layout";
import {
  useHostRuntimeClient,
  useHostRuntimeConnectionStatus,
  useHostRegistryLoaded,
  useHosts,
} from "@/runtime/host-runtime";
import type { Theme } from "@/styles/theme";
import type { ShortcutKey } from "@/utils/format-shortcut";
import { usePluginHostNavigation } from "./host-navigation";
import { resolvePluginIcon } from "./icons";
import { toPluginTheme } from "./theme";
import { useModelVisibility } from "@/stores/model-visibility-store";
import { useSessionStore } from "@/stores/session-store";
import { pluginRegistry, useInstalledPlugin, usePluginInstallations } from "./registry";
import { buildPluginSurfaceRoute, pluginScreenParamsFromRoute } from "./routes";
import {
  legacySidebarItemHostKey,
  pluginScreensHostKey,
  rememberPluginContributionHost,
} from "./contribution-host";
import { FeishuHostSetup } from "./feishu-host-setup";
import { SurfaceErrorBoundary } from "./surface-error-boundary";
import { PluginInstallationProvider } from "./installation-provider";
import {
  getPluginSurfaceContributionServerIds,
  resolvePluginScreenTitle,
  resolvePluginSurfaceContribution,
  type PluginSurfaceContributionIdentity,
} from "./surface-contribution";
import { resolvePluginPlatform } from "./platform";

const EMPTY_SHORTCUT_KEYS: ShortcutKey[] = [];
const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const pluginThemeMapping = (theme: Theme) => ({
  theme: toPluginTheme(theme),
});
const ThemedX = withUnistyles(X);

function routeParam(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

function PluginHeaderIcon({
  Icon,
  color = "",
}: {
  Icon: ReturnType<typeof resolvePluginIcon>;
  color?: string;
}) {
  return <Icon size={16} color={color} />;
}

const ThemedPluginHeaderIcon = withUnistyles(PluginHeaderIcon);

function SurfaceRenderer({
  Surface,
  plugin,
  layout,
  host,
  params,
  hostSelection,
  theme,
}: {
  Surface: ComponentType<PluginScreenProps>;
  plugin: NonNullable<ReturnType<typeof useInstalledPlugin>>;
  layout: PluginScreenProps["layout"];
  host: PluginScreenProps["host"];
  params: PluginScreenParams;
  hostSelection?: PluginScreenProps["hostSelection"];
  theme: PluginTheme;
}) {
  const navigation = usePluginHostNavigation(host.id);
  const hiddenModels = useModelVisibility(state => state.hiddenModels);
  const [picker, browseDirectory] = useState<Parameters<NonNullable<PluginScreenProps["browseDirectory"]>>[0] | null>(null);
  const pickerRequest = useMemo(() => ({ preferredHostId: host.id }), [host.id]);
  const directoryPicker = useMemo(
    () => (picker ? { ...picker, hostId: host.id } : undefined),
    [host.id, picker],
  );
  const closePicker = useCallback(() => browseDirectory(null), []);
  return (
    <PluginInstallationProvider plugin={plugin}>
      <Surface
        theme={theme}
        host={host}
        layout={layout}
        hostSelection={hostSelection}
        navigation={navigation}
        browseDirectory={browseDirectory}
        hiddenModels={hiddenModels}
        params={params}
      />
      {directoryPicker && (
        <AddProjectFlow
          request={pickerRequest}
          directoryPicker={directoryPicker}
          onClose={closePicker}
        />
      )}
    </PluginInstallationProvider>
  );
}

const ThemedSurfaceRenderer = withUnistyles(SurfaceRenderer);

function SurfaceFallback({
  serverId,
  knownHost,
  validRoute,
}: {
  serverId: string;
  knownHost: boolean;
  validRoute: boolean;
}) {
  const { t } = useTranslation();
  const hostsLoaded = useHostRegistryLoaded();
  const connection = useHostRuntimeConnectionStatus(serverId);
  const unsupported = useSessionStore((state) => {
    const info = state.sessions[serverId]?.serverInfo;
    return !!info && info.features?.plugins !== true;
  });
  const status = useSyncExternalStore(
    pluginRegistry.subscribe,
    () => pluginRegistry.getCatalogStatus(serverId),
    () => "loading" as const,
  );
  if (!validRoute || (hostsLoaded && !knownHost))
    return <Text style={styles.errorText}>{t("pluginCopy.surfaceUnavailable")}</Text>;
  if (connection === "offline" || connection === "error")
    return <Text style={styles.errorText}>{t("pluginCopy.offline")}</Text>;
  if (connection === "online") {
    if (status === "error")
      return <Text style={styles.errorText}>{t("settings.plugins.states.errorTitle")}</Text>;
    if (unsupported || status === "ready")
      return <Text style={styles.errorText}>{t("pluginCopy.surfaceUnavailable")}</Text>;
  }
  return <Text style={styles.loadingText}>{t("settings.plugins.states.loading")}</Text>;
}

export function PluginSurfaceScreen() {
  const { t } = useTranslation();
  const routeParams = useLocalSearchParams<{
    serverId?: string | string[];
    pluginId?: string | string[];
    contributionKind?: string | string[];
    contributionId?: string | string[];
  }>();
  const serverId = routeParam(routeParams.serverId);
  const pluginId = routeParam(routeParams.pluginId);
  const contributionKind = routeParam(routeParams.contributionKind);
  const contributionId = routeParam(routeParams.contributionId);
  const paramsKey = JSON.stringify(pluginScreenParamsFromRoute(routeParams));
  // Keyed by content: the route hands back a new object on every render.
  const params = useMemo<PluginScreenParams>(() => JSON.parse(paramsKey), [paramsKey]);
  const identity = useMemo<PluginSurfaceContributionIdentity | null>(() => {
    if (contributionKind !== "sidebar" && contributionKind !== "surface") return null;
    return { kind: contributionKind, id: contributionId };
  }, [contributionId, contributionKind]);
  const plugin = useInstalledPlugin(serverId, pluginId);
  const installations = usePluginInstallations(pluginId);
  const hosts = useHosts();
  const client = useHostRuntimeClient(serverId);
  const compact = useIsCompactFormFactor();
  const { sidebarItem, surface } = useMemo(
    () => resolvePluginSurfaceContribution(plugin, identity),
    [identity, plugin],
  );
  const selectedHost = hosts.find((host) => host.serverId === serverId);
  const hostLabel = selectedHost?.label ?? serverId;
  // The hosts this contribution is installed on; the filter shows when there is a choice.
  const filterHosts = useMemo(() => {
    if (!identity) return [];
    const serverIds = getPluginSurfaceContributionServerIds(installations, pluginId, identity);
    return hosts.filter((candidate) => serverIds.includes(candidate.serverId));
  }, [hosts, identity, installations, pluginId]);
  const title = useMemo(
    () =>
      surface
        ? resolvePluginScreenTitle(surface, sidebarItem, params)
        : (sidebarItem?.title ?? t("settings.plugins.title")),
    [params, sidebarItem, surface, t],
  );
  const Icon = sidebarItem ? resolvePluginIcon(sidebarItem.icon) : null;
  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(`/h/${encodeURIComponent(serverId)}`);
  }, [serverId]);
  const layout = useMemo(() => ({ compact, platform: resolvePluginPlatform() }), [compact]);
  const host = useMemo(() => ({ id: serverId, label: hostLabel }), [hostLabel, serverId]);
  const headerLeft = useMemo(
    () => (
      <>
        {Icon ? (
          <HeaderIconBadge>
            <ThemedPluginHeaderIcon Icon={Icon} uniProps={mutedColorMapping} />
          </HeaderIconBadge>
        ) : null}
        <ScreenTitle testID="plugin-surface-title">{title}</ScreenTitle>
      </>
    ),
    [Icon, title],
  );
  const selectHost = useCallback(
    (nextServerId: string) => {
      if (
        !identity ||
        nextServerId === serverId ||
        !filterHosts.some((h) => h.serverId === nextServerId)
      )
        return;
      rememberPluginContributionHost(
        identity.kind === "sidebar"
          ? legacySidebarItemHostKey(pluginId, identity.id)
          : pluginScreensHostKey(pluginId),
        nextServerId,
      );
      router.replace(buildPluginSurfaceRoute(nextServerId, pluginId, identity, params));
    },
    [identity, serverId, filterHosts, pluginId, params],
  );
  const [setup, setSetup] = useState<{ id: string; from: string; ready: () => void } | null>(null);
  const closeSetup = useCallback(() => setSetup(null), []);
  const readySetup = useCallback(() => {
    if (!setup) return;
    setSetup(null);
    setup.ready();
  }, [setup]);
  const prepare = useCallback(
    (id: string, ready: () => void) => {
      if (
        pluginId === "feishu-assistant" &&
        id !== serverId &&
        hosts.some((h) => h.serverId === id)
      )
        setSetup({ id, from: serverId, ready });
    },
    [hosts, pluginId, serverId],
  );
  const hostSelection = useMemo(
    () =>
      surface?.handlesHostSelection
        ? {
            hosts: hosts.map(({ serverId: id, label }) => ({
              serverId: id,
              label,
              available: filterHosts.some((h) => h.serverId === id),
            })),
            select: selectHost,
            ...(pluginId === "feishu-assistant" && { prepare }),
          }
        : undefined,
    [surface, hosts, filterHosts, selectHost, pluginId, prepare],
  );
  const hostFilter = useMemo(
    () =>
      !hostSelection && filterHosts.length > 1 ? (
        <HostFilter
          hosts={filterHosts}
          selectedHost={serverId}
          onSelectHost={selectHost}
          includeAllHost={false}
          triggerTestID="plugin-host-filter-trigger"
        />
      ) : null,
    [hostSelection, filterHosts, serverId, selectHost],
  );
  const headerRight = useMemo(
    () => (
      <>
        {hostFilter}
        <HeaderToggleButton
          accessibilityLabel={t("pluginCopy.close")}
          onPress={close}
          testID="plugin-surface-close"
          tooltipKeys={EMPTY_SHORTCUT_KEYS}
          tooltipLabel="Close"
          tooltipSide="bottom"
        >
          <ThemedX size={18} uniProps={mutedColorMapping} />
        </HeaderToggleButton>
      </>
    ),
    [t, close, hostFilter],
  );

  return (
    <View style={styles.screen}>
      {compact ? (
        <CompactHeader
          navigation="back"
          onBack={close}
          title={title}
          titleTestID="plugin-surface-title"
          actions={hostFilter}
        />
      ) : (
        <ScreenHeader left={headerLeft} right={headerRight} />
      )}
      <View style={styles.body}>
        {plugin && surface && client ? (
          <SurfaceErrorBoundary
            key={`${serverId}/${pluginId}/${identity?.kind}/${contributionId}`}
            installation={plugin}
            Surface={surface.Component}
          >
            <ThemedSurfaceRenderer
              Surface={surface.Component}
              plugin={plugin}
              host={host}
              layout={layout}
              hostSelection={hostSelection}
              params={params}
              uniProps={pluginThemeMapping}
            />
          </SurfaceErrorBoundary>
        ) : (
          <SurfaceFallback
            serverId={serverId}
            knownHost={!!selectedHost}
            validRoute={!!identity && !!contributionId && !!serverId && !!pluginId}
          />
        )}
        {setup && setup.from === serverId && pluginId === "feishu-assistant" && (
          <FeishuHostSetup
            key={setup.id}
            id={setup.id}
            label={hosts.find((h) => h.serverId === setup.id)?.label ?? setup.id}
            canOpen={filterHosts.some((h) => h.serverId === setup.id)}
            onClose={closeSetup}
            onReady={readySetup}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  body: {
    flex: 1,
  },
  loadingText: { color: theme.colors.foregroundMuted, padding: theme.spacing[4] },
  errorText: {
    color: theme.colors.statusDanger,
    padding: theme.spacing[4],
  },
}));
