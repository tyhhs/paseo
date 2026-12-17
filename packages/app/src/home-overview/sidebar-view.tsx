import { useSessionTitleStyle } from "./session-colors";
import { FavoriteButton, useFavorites } from "./favorites";
import { favoriteKey, type Favorite } from "@/hosts/shared-favorites";
import { Button } from "@/components/ui/button";
import { AdaptiveRenameModal } from "@/components/rename-modal";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { isNative, isWeb } from "@/constants/platform";
import { Pin, PinOff, X } from "lucide-react-native";
import { SessionHoverCard } from "@/components/session-hover-card";
import { useDismissedSessions } from "./sidebar-dismissed";
import { useRecentPin, useRecentPins } from "./sidebar-pins";
import { ResizeHandle } from "@/components/resize-handle";
import { resolveActiveSessionHeight, useActiveSessionHeight } from "./sidebar-height";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { useStableEvent } from "@/hooks/use-stable-event";
import {
  AppState,
  FlatList,
  SectionList,
  Pressable,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { groupSessionsByDate, recentSessions, type HomeSession } from "./model";

export function ActiveSessionSidebarView({
  sessions,
  favorites = [],
  favoritesError = null,
  selectedKey = null,
  loading,
  openSession,
  compact = false,
  onBeforeNavigate,
}: {
  sessions: readonly HomeSession[];
  favorites?: readonly Favorite[];
  favoritesError?: string | null;
  selectedKey?: string | null;
  loading: boolean;
  compact?: boolean;
  onBeforeNavigate?: () => void;
  openSession(serverId: string, agentId: string): void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"recent" | "favorites">("recent");
  const recentTabState = useMemo(() => ({ selected: tab === "recent" }), [tab]);
  const favoritesTabState = useMemo(() => ({ selected: tab === "favorites" }), [tab]);
  const showRecent = useStableEvent(() => setTab("recent"));
  const showFavorites = useStableEvent(() => {
    setTab("favorites");
    void useFavorites.getState().refresh();
  });
  const { height: windowHeight } = useWindowDimensions();
  const savedHeight = useActiveSessionHeight((state) => state.height);
  const saveHeight = useActiveSessionHeight((state) => state.setHeight);
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);
  const sectionHeight = resolveActiveSessionHeight(previewHeight ?? savedHeight, windowHeight);
  const splitSizes = useMemo(
    () => [sectionHeight / windowHeight, 1 - sectionHeight / windowHeight],
    [sectionHeight, windowHeight],
  );
  const previewResize = useStableEvent((_groupId: string, sizes: number[]) => {
    setPreviewHeight(resolveActiveSessionHeight(sizes[0]! * windowHeight, windowHeight));
  });
  const commitResize = useStableEvent((_groupId: string, sizes: number[]) => {
    saveHeight(resolveActiveSessionHeight(sizes[0]! * windowHeight, windowHeight));
    setPreviewHeight(null);
  });
  const sectionStyle = useMemo(
    () => [
      styles.section,
      compact ? styles.compactSection : { height: sectionHeight, maxHeight: sectionHeight },
    ],
    [compact, sectionHeight],
  );
  const [signalFilter, setSignalFilter] = useState<HomeSession["state"] | null>(null);
  const toggleSignal = useStableEvent((state: HomeSession["state"]) => {
    setSignalFilter((current) =>
      current !== null && signalGroup(current) === signalGroup(state) ? null : state,
    );
  });
  const clearSignal = useStableEvent(() => setSignalFilter(null));
  const [day, setDay] = useState(() => new Date().toDateString());
  const dismissals = useDismissedSessions();
  const dismissSession = useStableEvent((key: string) => dismissals.dismiss(day, key));
  useEffect(() => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const refreshDay = () => setDay(new Date().toDateString());
    const timer = setTimeout(refreshDay, midnight.getTime() - now.getTime() + 50);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshDay();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [day]);
  const favoriteKeys = useMemo(() => new Set(favorites.map(favoriteKey)), [favorites]);
  const missingFavorites = useMemo(
    () =>
      favorites.filter(
        (entry) => !sessions.some((session) => sessionKey(session) === favoriteKey(entry)),
      ),
    [favorites, sessions],
  );
  const visibleSessions = useMemo(() => {
    const filtered = sessions.filter((row) => {
      const included =
        tab === "favorites"
          ? favoriteKeys.has(sessionKey(row))
          : !(dismissals.day === day && dismissals.hidden.includes(sessionKey(row)));
      return (
        included && (signalFilter === null || signalGroup(row.state) === signalGroup(signalFilter))
      );
    });
    return tab === "recent"
      ? recentSessions(filtered)
      : filtered.sort(
          (a, b) => b.agent.lastActivityAt.getTime() - a.agent.lastActivityAt.getTime(),
        );
  }, [signalFilter, dismissals, day, tab, sessions, favoriteKeys]);
  const empty = useMemo(() => {
    let message = t(tab === "favorites" ? "homeOverview.favoritesEmpty" : "homeOverview.empty");
    if (tab === "favorites" && missingFavorites.length) return null;
    if (loading) message = t("homeOverview.loading");
    return <Text style={styles.empty}>{message}</Text>;
  }, [loading, t, tab, missingFavorites.length]);
  const unavailableFavorites = useMemo(
    () =>
      tab === "favorites" ? (
        <View>
          {missingFavorites.map((entry) => (
            <UnavailableFavorite key={favoriteKey(entry)} entry={entry} />
          ))}
        </View>
      ) : null,
    [tab, missingFavorites],
  );
  const handleOpenSession = useStableEvent((serverId: string, agentId: string) => {
    onBeforeNavigate?.();
    openSession(serverId, agentId);
  });
  const renderItem = useStableEvent(({ item }: { item: HomeSession }) => (
    <ActiveSessionRow
      item={item}
      selected={sessionKey(item) === selectedKey}
      favoriteMode={tab === "favorites"}
      compact={compact}
      openSession={handleOpenSession}
      toggleSignal={toggleSignal}
      signalFilter={signalFilter}
      dismissSession={dismissSession}
    />
  ));
  return (
    <View style={sectionStyle} testID="sidebar-cross-host-active">
      <View style={styles.heading}>
        <View style={styles.tabs} accessibilityRole="tablist">
          <Pressable
            accessibilityRole="tab"
            accessibilityState={recentTabState}
            testID="sidebar-tab-recent"
            onPress={showRecent}
            style={[styles.tab, tab === "recent" && styles.tabSelected]}
          >
            <Text style={styles.label}>{t("homeOverview.recent")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={favoritesTabState}
            testID="sidebar-tab-favorites"
            onPress={showFavorites}
            style={[styles.tab, tab === "favorites" && styles.tabSelected]}
          >
            <Text style={styles.label}>{t("homeOverview.favorites")}</Text>
          </Pressable>
        </View>
        {signalFilter !== null && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("homeOverview.clearSignalFilter")}
            testID="sidebar-clear-signal-filter"
            onPress={clearSignal}
            style={styles.signalFilter}
          >
            <Text numberOfLines={1} style={[styles.signal, signalStyle(signalFilter)]}>
              {t(`homeOverview.signal.${signalGroup(signalFilter)}`)}
            </Text>
          </Pressable>
        )}
      </View>
      {tab === "favorites" && favoritesError && (
        <Text accessibilityRole="alert" style={styles.empty}>
          {favoritesError}
        </Text>
      )}
      {tab === "recent" ? (
        <RecentSessionsList
          sessions={visibleSessions}
          day={day}
          selectedKey={selectedKey}
          empty={empty}
          renderItem={renderItem}
        />
      ) : (
        <FlatList
          nestedScrollEnabled
          data={visibleSessions}
          extraData={`${selectedKey}:${tab}`}
          style={styles.list}
          keyExtractor={sessionKey}
          ListEmptyComponent={empty}
          ListFooterComponent={unavailableFavorites}
          renderItem={renderItem}
        />
      )}
      {!compact && (
        <View style={styles.resizeBoundary}>
          <ResizeHandle
            testID="active-session-sidebar-resize"
            direction="vertical"
            groupId="active-session-sidebar"
            index={0}
            sizes={splitSizes}
            containerSize={windowHeight}
            onPreviewResizeSplit={previewResize}
            onResizeSplit={commitResize}
          />
        </View>
      )}
    </View>
  );
}
function RecentSessionsList({
  sessions,
  day,
  selectedKey,
  empty,
  renderItem,
}: {
  sessions: readonly HomeSession[];
  day: string;
  selectedKey: string | null;
  empty: ReactElement | null;
  renderItem: (input: { item: HomeSession }) => ReactElement;
}) {
  const { t, i18n } = useTranslation();
  const [visibleCount, setVisibleCount] = useState(30);
  const pinnedKeys = useRecentPins((state) => state.keys);
  const { pinned, remaining } = useMemo(() => {
    if (!pinnedKeys.length) return { pinned: [], remaining: sessions };
    const keys = new Set(pinnedKeys);
    const pins: HomeSession[] = [];
    const regular: HomeSession[] = [];
    for (const session of sessions) {
      if (keys.has(sessionKey(session))) pins.push(session);
      else regular.push(session);
    }
    return { pinned: pins, remaining: regular };
  }, [sessions, pinnedKeys]);
  const remainingCount = remaining.length;
  const sections = useMemo(() => {
    const groups = groupSessionsByDate(remaining.slice(0, visibleCount));
    if (pinned.length) groups.unshift({ key: "pinned", date: null, data: pinned });
    return groups;
  }, [remaining, pinned, visibleCount]);
  const loadMore = useStableEvent(() => {
    setVisibleCount((count) => (count < remainingCount ? count + 30 : count));
  });
  const renderHeader = useCallback(
    ({ section }: { section: (typeof sections)[number] }) => {
      let label: string;
      if (section.key === "pinned") label = t("homeOverview.pinned");
      else if (!section.date) label = t("homeOverview.noMessageDate");
      else if (section.key === day) label = t("agentList.dateSections.today");
      else {
        label = section.date.toLocaleDateString(i18n.language, {
          year: section.date.getFullYear() === new Date(day).getFullYear() ? undefined : "numeric",
          month: "long",
          day: "numeric",
        });
      }
      return (
        <Text accessibilityRole="header" style={styles.dateHeader} testID="recent-date-header">
          {label}
        </Text>
      );
    },
    [day, i18n.language, t],
  );
  const footer = useMemo(
    () =>
      visibleCount < remainingCount ? (
        <Button variant="ghost" size="sm" onPress={loadMore} testID="recent-load-more">
          {t("sessions.actions.loadMore")}
        </Button>
      ) : null,
    [visibleCount, remainingCount, loadMore, t],
  );
  return (
    <SectionList
      testID="recent-sessions-list"
      nestedScrollEnabled
      sections={sections}
      extraData={`${selectedKey}:${day}`}
      style={styles.list}
      keyExtractor={sessionKey}
      renderItem={renderItem}
      renderSectionHeader={renderHeader}
      stickySectionHeadersEnabled
      initialNumToRender={30}
      maxToRenderPerBatch={30}
      onEndReached={loadMore}
      onEndReachedThreshold={0.3}
      ListEmptyComponent={empty}
      ListFooterComponent={footer}
    />
  );
}

function UnavailableFavorite({ entry }: { entry: Favorite }) {
  const titleStyle = useSessionTitleStyle(entry.serverId, entry.agentId);
  const { t } = useTranslation();
  return (
    <View style={styles.unavailable}>
      <View style={styles.unavailableText}>
        <Text numberOfLines={1} style={[styles.label, titleStyle]}>
          {entry.title}
        </Text>
        <Text style={styles.label}>
          {entry.hostLabel} · {t("homeOverview.favoriteUnavailable")}
        </Text>
      </View>
      <FavoriteButton {...entry} />
    </View>
  );
}

const sessionKey = (row: HomeSession) =>
  favoriteKey({ serverId: row.agent.serverId, agentId: row.agent.id });
const rowStyle = ({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [
  styles.row,
  (hovered || pressed) && styles.hover,
];
function ActiveSessionRow({
  item,
  selected: sessionSelected,
  favoriteMode,
  compact,
  openSession,
  toggleSignal,
  signalFilter,
  dismissSession,
}: {
  item: HomeSession;
  selected: boolean;
  favoriteMode: boolean;
  dismissSession(key: string): void;
  compact: boolean;
  signalFilter: HomeSession["state"] | null;
  toggleSignal(state: HomeSession["state"]): void;
  openSession(serverId: string, agentId: string): void;
}) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const enter = useStableEvent(() => setHovered(true));
  const leave = useStableEvent(() => setHovered(false));
  const focus = useStableEvent(() =>
    setFocused(!isWeb || document.activeElement?.matches(":focus-visible") === true),
  );
  const blur = useStableEvent(() => setFocused(false));
  const title = item.agent.title || item.agent.provider;
  const actionStyle = compact ? styles.compactAction : styles.action;
  const pinned = useRecentPin(item.agent.serverId, item.agent.id);
  const showActions = hovered || focused || compact || isNative;
  const showDismiss = !favoriteMode && !pinned && showActions;
  const togglePin = useStableEvent(() => useRecentPins.getState().toggle(sessionKey(item)));
  const pinLabel = t(pinned ? "homeOverview.unpinRecent" : "homeOverview.pinRecent", {
    name: title,
  });
  const dismiss = useStableEvent(() => dismissSession(sessionKey(item)));
  const filterSignal = useStableEvent(() => toggleSignal(item.state));
  const selected = signalFilter !== null && signalGroup(signalFilter) === signalGroup(item.state);
  const signalAccessibilityState = useMemo(() => ({ selected }), [selected]);
  const sessionAccessibilityState = useMemo(
    () => ({ selected: sessionSelected }),
    [sessionSelected],
  );
  const titleStyle = useSessionTitleStyle(item.agent.serverId, item.agent.id);
  const client = useHostRuntimeClient(item.agent.serverId);
  const [editing, setEditing] = useState(false);
  const closeRename = useStableEvent(() => setEditing(false));
  const saveName = useStableEvent(async (value: string) => {
    if (!client) throw new Error("Host disconnected");
    await client.updateAgent(item.agent.id, { name: value.trim() });
  });
  const open = useStableEvent((event: GestureResponderEvent) => {
    if (isWeb && client && "detail" in event.nativeEvent && event.nativeEvent.detail === 2) {
      setEditing(true);
      return;
    }
    openSession(item.agent.serverId, item.agent.id);
  });
  const pressableStyle = useStableEvent((state: Parameters<typeof rowStyle>[0]) => [
    rowStyle(state),
    compact && styles.compactRow,
    showDismiss && (compact ? styles.compactTwoActions : styles.twoActions),
    sessionSelected && styles.selectedRow,
  ]);
  return (
    <View style={styles.rowContainer} onPointerEnter={enter} onPointerLeave={leave}>
      <SessionHoverCard
        disabled={compact || editing}
        agentId={item.agent.id}
        title={title}
        serverId={item.agent.serverId}
        hostLabel={item.agent.serverLabel}
        workspaceId={item.agent.workspaceId}
        cwd={item.agent.cwd}
        lastActivityAt={item.agent.lastActivityAt}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.agent.serverLabel} · ${title} · ${t(`homeOverview.state.${item.state}`)}`}
          testID={`sidebar-active-session-${item.agent.serverId}-${item.agent.id}`}
          accessibilityState={sessionAccessibilityState}
          onPress={open}
          onFocus={focus}
          onBlur={blur}
          style={pressableStyle}
        >
          <View style={styles.line}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[styles.title, titleStyle]}
              testID="sidebar-active-title"
            >
              {title}
            </Text>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={styles.meta}
              testID="sidebar-active-host"
            >
              {item.agent.serverLabel}
            </Text>
          </View>
        </Pressable>
      </SessionHoverCard>
      <View
        style={[
          styles.removeSlot,
          compact && styles.compactRemoveSlot,
          !showActions && styles.hiddenActions,
        ]}
        pointerEvents={showActions ? "auto" : "none"}
      >
        {favoriteMode ? (
          <FavoriteButton
            serverId={item.agent.serverId}
            agentId={item.agent.id}
            title={title}
            hostLabel={item.agent.serverLabel}
          />
        ) : (
          <>
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <Button
                  size="md"
                  variant="ghost"
                  style={actionStyle}
                  leftIcon={pinned ? PinOff : Pin}
                  testID={`sidebar-pin-${item.agent.serverId}-${item.agent.id}`}
                  accessibilityLabel={pinLabel}
                  disabled={!showActions}
                  onPress={togglePin}
                  onFocus={focus}
                  onBlur={blur}
                />
              </TooltipTrigger>
              <TooltipContent side="right">
                <Text>{pinLabel}</Text>
              </TooltipContent>
            </Tooltip>
            {showDismiss && (
              <Tooltip delayDuration={200}>
                <TooltipTrigger asChild>
                  <Button
                    size="xs"
                    variant="ghost"
                    style={actionStyle}
                    leftIcon={X}
                    accessibilityLabel={t("homeOverview.removeRecent", {
                      name: title,
                    })}
                    onPress={dismiss}
                    onFocus={focus}
                    onBlur={blur}
                  />
                </TooltipTrigger>
                <TooltipContent side="right">
                  <Text>{t("homeOverview.removeRecentHint")}</Text>
                </TooltipContent>
              </Tooltip>
            )}
          </>
        )}
      </View>
      <Tooltip delayDuration={200}>
        <TooltipTrigger asChild>
          <Pressable
            testID={`sidebar-signal-${item.agent.serverId}-${item.agent.id}`}
            accessibilityRole="button"
            accessibilityLabel={t("homeOverview.filterSignal", {
              state: t(`homeOverview.state.${item.state}`),
            })}
            accessibilityState={signalAccessibilityState}
            onPress={filterSignal}
            style={[styles.signalSlot, compact && styles.compactSignalSlot]}
          >
            <Text numberOfLines={1} style={[styles.signal, signalStyle(item.state)]}>
              {t(`homeOverview.signal.${signalGroup(item.state)}`)}
            </Text>
          </Pressable>
        </TooltipTrigger>
        <TooltipContent side="right">
          <Text>{t(`homeOverview.state.${item.state}`)}</Text>
        </TooltipContent>
      </Tooltip>
      <AdaptiveRenameModal
        visible={editing}
        title={t("workspace.tabs.menu.renameAgent")}
        initialValue={title}
        maxLength={200}
        onClose={closeRename}
        onSubmit={saveName}
        testID="sidebar-active-rename-modal"
      />
    </View>
  );
}
function signalGroup(state: HomeSession["state"]) {
  if (state === "running" || state === "starting") return "running";
  if (state === "waiting" || state === "attention") return "waiting";
  if (state === "finished" || state === "failed") return state;
  return "idle";
}
function signalStyle(state: HomeSession["state"]) {
  switch (state) {
    case "finished":
      return styles.signalSuccess;
    case "running":
    case "starting":
      return styles.signalRunning;
    case "failed":
      return styles.signalDanger;
    case "waiting":
    case "attention":
      return styles.signalWarning;
    default:
      return styles.signalUnknown;
  }
}
const styles = StyleSheet.create((theme) => ({
  dateHeader: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    backgroundColor: theme.colors.surfaceSidebar,
  },
  tabs: { flexDirection: "row", gap: 16 },
  tab: { paddingVertical: 6, borderBottomWidth: 2, borderBottomColor: "transparent" },
  tabSelected: { borderBottomColor: theme.colors.foreground },
  unavailable: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  unavailableText: { flex: 1, minWidth: 0 },
  section: {
    maxHeight: 300,
    flexShrink: 1,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    paddingBottom: 8,
  },
  resizeBoundary: { position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 10 },
  compactSection: { maxHeight: "40%" },
  compactRow: { minHeight: 48, paddingRight: 100 },
  twoActions: { paddingRight: 100 },
  compactTwoActions: { paddingRight: 132 },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
  },
  rowContainer: { position: "relative" },
  signalFilter: {
    minWidth: 48,
    paddingHorizontal: 8,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 16,
  },
  label: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  meta: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    flexGrow: 1,
    flexBasis: theme.fontSize.sm,
    minWidth: 0,
  },
  list: { flexGrow: 0, flexShrink: 1 },
  row: {
    marginHorizontal: 8,
    borderRadius: 8,
    paddingLeft: 10,
    paddingRight: 72,
    paddingVertical: 7,
    minHeight: 36,
    justifyContent: "center",
  },
  selectedRow: { backgroundColor: theme.colors.surfaceSidebarSelected },
  hover: { backgroundColor: theme.colors.surface2 },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  hiddenActions: { opacity: 0 },
  action: { width: 28, minHeight: 28, paddingHorizontal: 0 },
  compactAction: { width: 40, minHeight: 40, paddingHorizontal: 0 },
  removeSlot: {
    position: "absolute",
    flexDirection: "row-reverse",
    right: 48,
    top: 0,
    minWidth: 28,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  compactRemoveSlot: { right: 56, minWidth: 40, height: 48 },
  signalSlot: {
    position: "absolute",
    right: 0,
    top: 0,
    width: 48,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  compactSignalSlot: { width: 52, height: 48, right: 4 },
  signal: { fontSize: theme.fontSize.sm },
  signalSuccess: { color: theme.colors.statusDotSuccess },
  signalRunning: { color: theme.colors.statusDotRunning },
  signalDanger: { color: theme.colors.statusDotDanger },
  signalWarning: { color: theme.colors.statusDotWarning },
  signalUnknown: { color: theme.colors.foregroundExtraMuted },
  title: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
    flexGrow: 3,
    flexBasis: 0,
    minWidth: 0,
  },
  empty: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
}));
