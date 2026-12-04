import { useCallback, useMemo, useState } from "react";
import { StyleSheet, ScrollView, View, Pressable, Text } from "react-native";
import { useToast } from "@getpaseo/plugin/client/react-native";
import { usePaseo, useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  effective,
  rulesRpc,
  modelsRpc,
  saveRpc,
  type Rules,
} from "../shared/contracts.js";
import { Button, Choice, Input, Label, NavItem, Row, useColors } from "./ui.js";
const newGroup: Rules["groups"][string] = {
  enabled: true,
  peMode: "inherit",
  pe: "",
  model: null,
  trigger: null,
  keywords: null,
  delivery: null,
};
interface Packet {
  config: Rules;
  revision: number;
  models: string[];
  workspaces: { id: string; name: string; directory?: string }[];
  chats: { id: string; name: string }[];
}
type GroupRule = Rules["groups"][string];
type GroupMode = "inherit" | "custom" | "off";

function resolveGroupMode(rule: GroupRule | undefined): GroupMode {
  if (!rule) return "inherit";
  return rule.enabled ? "custom" : "off";
}

function groupStatusLabel(rule: GroupRule | undefined): string {
  if (!rule) return "使用全局";
  return rule.enabled ? "自定义" : "已关闭";
}

function buildChatDirectory(packet: Packet, selectedChat: string | null) {
  const chats = new Map(packet.chats.map((v) => [v.id, v.name]));
  for (const id of Object.keys(packet.config.groups)) {
    if (!chats.has(id)) chats.set(id, id);
  }
  if (selectedChat && !chats.has(selectedChat)) {
    chats.set(selectedChat, selectedChat);
  }
  const entries = [...chats];
  const configured = entries.filter(([id]) => packet.config.groups[id]);
  const overrides = Object.values(packet.config.groups);
  const paused = overrides.filter((v) => !v.enabled).length;
  return { chats, entries, configured, overridesCount: overrides.length, paused };
}

function GroupRow({
  id,
  name,
  rule,
  selected,
  choose,
}: {
  id: string;
  name: string;
  rule: GroupRule | undefined;
  selected: boolean;
  choose: (id: string) => void;
}) {
  const colors = useColors();
  const handlePress = useCallback(() => choose(id), [choose, id]);
  const accessibilityState = useMemo(() => ({ selected }), [selected]);
  const rowStyle = useMemo(
    () => [
      styles.groupRow,
      { backgroundColor: selected ? colors.surface2 : colors.surface0 },
    ],
    [colors.surface0, colors.surface2, selected],
  );
  const nameStyle = useMemo(
    () => ({
      color: selected ? colors.accent : colors.foreground,
      fontWeight: "600" as const,
    }),
    [colors.accent, colors.foreground, selected],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={accessibilityState}
      onPress={handlePress}
      style={rowStyle}
    >
      <Text numberOfLines={2} style={nameStyle}>
        {name}
      </Text>
      <Label muted>{groupStatusLabel(rule)}</Label>
    </Pressable>
  );
}

function GroupDirectory({
  compact,
  chat,
  search,
  limit,
  matches,
  query,
  groups,
  onSearch,
  onLoadMore,
  onChoose,
}: {
  compact: boolean;
  chat: string;
  search: string;
  limit: number;
  matches: [string, string][];
  query: string;
  groups: Rules["groups"];
  onSearch: (text: string) => void;
  onLoadMore: () => void;
  onChoose: (id: string) => void;
}) {
  const colors = useColors();
  const directoryStyle = useMemo(
    () => [
      styles.directory,
      compact ? styles.full : styles.rail,
      { borderColor: colors.border },
    ],
    [colors.border, compact],
  );
  return (
    <View style={directoryStyle}>
      <Input placeholder="搜索群名或群 ID" value={search} set={onSearch} />
      <Label strong>{query ? "搜索结果" : "已单独配置"}</Label>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.rows}
      >
        {matches.slice(0, limit).map(([id, name]) => (
          <GroupRow
            key={id}
            id={id}
            name={name}
            rule={groups[id]}
            selected={chat === id}
            choose={onChoose}
          />
        ))}
        {!matches.length && (
          <Label muted>{query ? "未找到匹配的群聊" : "暂无单独配置的群聊"}</Label>
        )}
        {matches.length > limit && (
          <Button label="显示更多群聊" onPress={onLoadMore} />
        )}
      </ScrollView>
    </View>
  );
}

function GroupModeBar({
  mode,
  onInherit,
  onDisable,
  onCustom,
  onOpenGlobal,
}: {
  mode: GroupMode;
  onInherit: () => void;
  onDisable: () => void;
  onCustom: () => void;
  onOpenGlobal: () => void;
}) {
  const colors = useColors();
  const noticeStyle = useMemo(
    () => [
      styles.notice,
      { backgroundColor: colors.surface1, borderColor: colors.border },
    ],
    [colors.border, colors.surface1],
  );
  return (
    <>
      <Row>
        <Button label="使用全局设置" active={mode === "inherit"} onPress={onInherit} />
        <Button label="关闭此群回复" active={mode === "off"} onPress={onDisable} />
        <Button label="自定义规则" active={mode === "custom"} onPress={onCustom} />
      </Row>
      {mode !== "custom" && (
        <View style={noticeStyle}>
          <Label strong>
            {mode === "off" ? "此群回复已关闭" : "此群使用全局规则"}
          </Label>
          {mode === "inherit" && (
            <>
              <Label muted>
                群内 @你的消息将按全局提示词、工作区和模型处理。
              </Label>
              <Row>
                <Button label="查看全局设置" onPress={onOpenGlobal} />
              </Row>
            </>
          )}
        </View>
      )}
    </>
  );
}

function RuleFields({
  account,
  cache,
  chat,
  global,
  config,
  group,
  workspaces,
  browseDirectory,
  hiddenModels,
  modelsExpanded,
  togglePrivate,
  choosePeMode,
  editPrompt,
  chooseWorkspace,
  toggleModels,
  chooseModel,
  chooseTrigger,
  editKeywords,
  chooseDelivery,
}: {
  account: string;
  cache: string;
  chat: string;
  global: boolean;
  config: Rules;
  group: GroupRule;
  workspaces: Packet["workspaces"];
  browseDirectory: PluginScreenProps["browseDirectory"];
  hiddenModels?: readonly string[];
  modelsExpanded: boolean;
  togglePrivate: () => void;
  choosePeMode: (peMode: GroupRule["peMode"]) => void;
  editPrompt: (pe: string) => void;
  chooseWorkspace: (workspaceId: string | null) => void;
  toggleModels: () => void;
  chooseModel: (model: string | null) => void;
  chooseTrigger: (trigger: GroupRule["trigger"]) => void;
  editKeywords: (text: string) => void;
  chooseDelivery: (delivery: GroupRule["delivery"]) => void;
}) {
  const val = chat ? group : config.global;
  const activeDelivery = val.delivery ?? config.global.delivery;
  return (
    <>
      {global && (
        <Row>
          <Button
            label={config.global.dm ? "私聊已启用" : "启用私聊"}
            active={config.global.dm}
            onPress={togglePrivate}
          />
        </Row>
      )}
      <Label>回复提示词</Label>
      {!!chat && (
        <Row>
          {(["inherit", "append", "replace"] as const).map((m, i) => (
            <Choice
              key={m}
              label={["使用全局提示词", "追加", "替换"][i]}
              active={group.peMode === m}
              value={m}
              choose={choosePeMode}
            />
          ))}
        </Row>
      )}
      {(!chat || group.peMode !== "inherit") && (
        <Input
          multi
          value={val.pe}
          set={editPrompt}
          placeholder="描述回复风格和业务规则"
        />
      )}
      <WorkspacePicker
        key={chat}
        cache={cache}
        options={workspaces}
        browseDirectory={browseDirectory}
        group={!!chat}
        globalId={config.global.workspaceId}
        value={val.workspaceId}
        choose={chooseWorkspace}
      />
      <ModelPicker
        hiddenModels={hiddenModels}
        defaultModel={chat ? config.global.model : undefined}
        model={val.model}
        cache={cache}
        account={account}
        workspaceId={val.workspaceId ?? config.global.workspaceId ?? null}
        expanded={modelsExpanded}
        toggle={toggleModels}
        choose={chooseModel}
      />
      {!!chat && (
        <>
          <Label>群消息触发条件</Label>
          <Row>
            <Choice
              label="@本人"
              active={group.trigger === null || group.trigger === "mention"}
              value={null}
              choose={chooseTrigger}
            />
            {(["keyword", "all"] as const).map((m, i) => (
              <Choice
                key={m}
                label={["关键词", "全部新消息"][i]}
                active={val.trigger === m}
                value={m}
                choose={chooseTrigger}
              />
            ))}
          </Row>
          {val.trigger === "keyword" && (
            <Input
              value={effective(config, chat, false).keywords.join("，")}
              set={editKeywords}
              placeholder="关键词，用逗号分隔"
            />
          )}
        </>
      )}
      <Label>群消息发送方式</Label>
      <Row>
        <Choice
          label="草稿确认"
          active={activeDelivery === "draft"}
          value={chat && config.global.delivery === "draft" ? null : "draft"}
          choose={chooseDelivery}
        />
        <Choice
          label="自动发送"
          active={activeDelivery === "auto"}
          value={chat && config.global.delivery === "auto" ? null : "auto"}
          choose={chooseDelivery}
        />
      </Row>
      <RulePreview chat={chat} config={config} />
    </>
  );
}

function RuleDetailPane({
  account,
  cache,
  chat,
  chatName,
  global,
  compact,
  config,
  savedConfig,
  group,
  mode,
  workspaces,
  browseDirectory,
  hiddenModels,
  modelsExpanded,
  saving,
  saveError,
  openGroupList,
  inheritGroup,
  disableGroup,
  enableGroup,
  openGlobalRules,
  togglePrivate,
  choosePeMode,
  editPrompt,
  chooseWorkspace,
  toggleModels,
  chooseModel,
  chooseTrigger,
  editKeywords,
  chooseDelivery,
  saveRules,
}: {
  account: string;
  cache: string;
  chat: string;
  chatName?: string;
  global: boolean;
  compact: boolean;
  config: Rules;
  savedConfig: Rules;
  group: GroupRule;
  mode: GroupMode;
  workspaces: Packet["workspaces"];
  browseDirectory: PluginScreenProps["browseDirectory"];
  hiddenModels?: readonly string[];
  modelsExpanded: boolean;
  saving: boolean;
  saveError?: string;
  openGroupList: () => void;
  inheritGroup: () => void;
  disableGroup: () => void;
  enableGroup: () => void;
  openGlobalRules: () => void;
  togglePrivate: () => void;
  choosePeMode: (peMode: GroupRule["peMode"]) => void;
  editPrompt: (pe: string) => void;
  chooseWorkspace: (workspaceId: string | null) => void;
  toggleModels: () => void;
  chooseModel: (model: string | null) => void;
  chooseTrigger: (trigger: GroupRule["trigger"]) => void;
  editKeywords: (text: string) => void;
  chooseDelivery: (delivery: GroupRule["delivery"]) => void;
  saveRules: () => void;
}) {
  return (
    <ScrollView
      key={global ? "global" : chat}
      style={styles.detail}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.rulesContent}
    >
      {compact && chat ? (
        <Row>
          <Button label="返回群聊列表" onPress={openGroupList} />
        </Row>
      ) : null}
      <Label strong>{global ? "默认回复规则" : chatName}</Label>
      {!!chat && (
        <GroupModeBar
          mode={mode}
          onInherit={inheritGroup}
          onDisable={disableGroup}
          onCustom={enableGroup}
          onOpenGlobal={openGlobalRules}
        />
      )}
      {(global || mode === "custom") && (
        <RuleFields
          account={account}
          cache={cache}
          chat={chat}
          global={global}
          config={config}
          group={group}
          workspaces={workspaces}
          browseDirectory={browseDirectory}
          hiddenModels={hiddenModels}
          modelsExpanded={modelsExpanded}
          togglePrivate={togglePrivate}
          choosePeMode={choosePeMode}
          editPrompt={editPrompt}
          chooseWorkspace={chooseWorkspace}
          toggleModels={toggleModels}
          chooseModel={chooseModel}
          chooseTrigger={chooseTrigger}
          editKeywords={editKeywords}
          chooseDelivery={chooseDelivery}
        />
      )}
      {!!saveError && <Label>{saveError}</Label>}
      <Row>
        <Button
          label="保存规则"
          active
          disabled={saving || config === savedConfig}
          onPress={saveRules}
        />
      </Row>
    </ScrollView>
  );
}

export function RulePage({
  account,
  cache,
  chat,
  compact,
  listening,
  browseDirectory,
  hiddenModels,
}: {
  account: string;
  cache: string;
  chat: string;
  compact: boolean;
  listening: boolean;
  browseDirectory: PluginScreenProps["browseDirectory"];
  hiddenModels?: readonly string[];
}) {
  const [selectedChat, selectChat] = useState<string | null>(chat || null);
  const get = useRpc(rulesRpc);
  const q = useQuery({
    queryKey: [cache, "rules"],
    queryFn: () => get({ account, includeModels: false }),
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  if (!q.data)
    return (
      <Button label={q.error?.message || "正在读取规则…"} onPress={q.refetch} />
    );
  return (
    <Editor
      account={account}
      key={q.data.revision}
      cache={cache}
      packet={q.data}
      selectedChat={selectedChat}
      compact={compact}
      listening={listening}
      browseDirectory={browseDirectory}
      hiddenModels={hiddenModels}
      select={selectChat}
      refresh={q.refetch}
    />
  );
}
function Editor({
  account,
  cache,
  packet,
  selectedChat,
  compact,
  listening,
  browseDirectory,
  hiddenModels,
  select,
  refresh,
}: {
  account: string;
  cache: string;
  packet: Packet;
  selectedChat: string | null;
  compact: boolean;
  listening: boolean;
  browseDirectory: PluginScreenProps["browseDirectory"];
  hiddenModels?: readonly string[];
  select: (chat: string | null) => void;
  refresh: () => void;
}) {
  const [config, set] = useState(packet.config);
  const [models, showModels] = useState(false);
  const save = useRpc(saveRpc);
  const toast = useToast();
  const mutation = useMutation({
    mutationFn: (nextConfig: Rules) =>
      save({ account, config: nextConfig, revision: packet.revision }),
    onSuccess: () => {
      toast.show("回复规则已保存", { variant: "success" });
      refresh();
    },
  });
  const { mutate: applyRules } = mutation;
  const colors = useColors();
  const panelStyle = useMemo(
    () => [styles.panel, { borderColor: colors.border }],
    [colors.border],
  );
  const tabsStyle = useMemo(
    () => [styles.tabs, { borderColor: colors.border }],
    [colors.border],
  );
  const emptyDetailStyle = useMemo(() => [styles.detail, styles.rulesContent], []);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(40);
  const { chats, entries, configured, overridesCount, paused } = useMemo(
    () => buildChatDirectory(packet, selectedChat),
    [packet, selectedChat],
  );
  const query = search.trim().toLowerCase();
  const matches = useMemo(
    () =>
      query
        ? entries.filter(([id, name]) =>
            (name + " " + id).toLowerCase().includes(query),
          )
        : configured,
    [configured, entries, query],
  );
  const global = selectedChat === "";
  const chat = global
    ? ""
    : selectedChat ?? (compact ? "" : configured[0]?.[0] ?? "");
  const showList = !global && (!compact || !chat);
  const group = config.groups[chat] ?? newGroup;
  const mode = resolveGroupMode(config.groups[chat]);
  const showEmptyDetail = !compact && !global && !chat;
  const showEditorPane = global || !!chat;
  const showSaveError = !!mutation.error && mutation.variables === config;
  const update = useCallback(
    (patch: Partial<Rules["global"]> | Partial<typeof group>) => {
      if (chat)
        set({
          ...config,
          groups: {
            ...config.groups,
            [chat]: { ...group, ...patch } as typeof group,
          },
        });
      else
        set({
          ...config,
          global: { ...config.global, ...patch } as Rules["global"],
        });
    },
    [chat, config, group]
  );
  const chooseChat = useCallback(
    (id: string | null) => {
      setSearch("");
      setLimit(40);
      select(id);
      showModels(false);
    },
    [select]
  );
  const handleSearch = useCallback((text: string) => {
    setSearch(text);
    setLimit(40);
  }, []);
  const loadMoreChats = useCallback(() => setLimit((prev) => prev + 40), []);
  const openGlobalRules = useCallback(() => chooseChat(""), [chooseChat]);
  const openGroupList = useCallback(() => chooseChat(null), [chooseChat]);
  const disableGroup = useCallback(() => update({ enabled: false }), [update]);
  const enableGroup = useCallback(() => update({ enabled: true }), [update]);
  const chooseModel = useCallback(
    (model: string | null) => {
      update({ model });
      showModels(false);
    },
    [update]
  );
  const choosePeMode = useCallback(
    (peMode: typeof group.peMode) => {
      update({ peMode });
    },
    [update]
  );
  const chooseTrigger = useCallback(
    (trigger: typeof group.trigger) => {
      update({ trigger });
    },
    [update]
  );
  const chooseDelivery = useCallback(
    (delivery: typeof group.delivery) => {
      update({ delivery });
    },
    [update]
  );
  const inheritGroup = useCallback(() => {
    set((previous) => {
      const groups = { ...previous.groups };
      delete groups[chat];
      return { ...previous, groups };
    });
  }, [chat]);
  const togglePrivate = useCallback(
    () => update({ dm: !config.global.dm }),
    [update, config.global.dm]
  );
  const editPrompt = useCallback((pe: string) => update({ pe }), [update]);
  const toggleModels = useCallback(() => showModels(!models), [models]);
  const editKeywords = useCallback(
    (text: string) => update({ keywords: text.split(/[，,]/) }),
    [update]
  );
  const chooseWorkspace = useCallback(
    (workspaceId: string | null) => update({ workspaceId }),
    [update]
  );
  const saveRules = useCallback(() => applyRules(config), [applyRules, config]);
  return (
    <View style={panelStyle}>
      <View accessibilityRole="tablist" style={tabsStyle}>
        <NavItem
          primary
          label={`群聊设置 · ${configured.length}`}
          selected={!global}
          value={null}
          choose={chooseChat}
        />
        <NavItem
          primary
          label="全局设置"
          selected={global}
          value=""
          choose={chooseChat}
        />
      </View>
      {!global && (
        <View style={styles.summary}>
          <Label muted>
            使用全局 {chats.size - overridesCount} · 自定义{" "}
            {overridesCount - paused} · 已关闭 {paused}
          </Label>
          <Label muted>{listening ? "主机监听中" : "主机监听未就绪"}</Label>
        </View>
      )}
      <View style={styles.columns}>
        {showList && (
          <GroupDirectory
            compact={compact}
            chat={chat}
            search={search}
            limit={limit}
            matches={matches}
            query={query}
            groups={packet.config.groups}
            onSearch={handleSearch}
            onLoadMore={loadMoreChats}
            onChoose={chooseChat}
          />
        )}
        {showEmptyDetail && (
          <View style={emptyDetailStyle}>
            <Label strong>默认使用全局规则</Label>
            <Label muted>搜索并选择群聊，即可为该群单独配置回复规则。</Label>
            <Row>
              <Button label="查看全局设置" onPress={openGlobalRules} />
            </Row>
          </View>
        )}
        {showEditorPane && (
          <RuleDetailPane
            account={account}
            cache={cache}
            chat={chat}
            chatName={chats.get(chat)}
            global={global}
            compact={compact}
            config={config}
            savedConfig={packet.config}
            group={group}
            mode={mode}
            workspaces={packet.workspaces}
            browseDirectory={browseDirectory}
            hiddenModels={hiddenModels}
            modelsExpanded={models}
            saving={mutation.isPending}
            saveError={showSaveError ? mutation.error?.message : undefined}
            openGroupList={openGroupList}
            inheritGroup={inheritGroup}
            disableGroup={disableGroup}
            enableGroup={enableGroup}
            openGlobalRules={openGlobalRules}
            togglePrivate={togglePrivate}
            choosePeMode={choosePeMode}
            editPrompt={editPrompt}
            chooseWorkspace={chooseWorkspace}
            toggleModels={toggleModels}
            chooseModel={chooseModel}
            chooseTrigger={chooseTrigger}
            editKeywords={editKeywords}
            chooseDelivery={chooseDelivery}
            saveRules={saveRules}
          />
        )}
      </View>
    </View>
  );
}

function RulePreview({ chat, config }: { chat: string; config: Rules }) {
  const resolved = effective(config, chat, false);
  return chat ? (
    <>
      <Label muted>
        {config.groups[chat] ? "已单独配置此群" : "此群使用全局规则"}
      </Label>
      <Label muted>
        生效模型 · {resolved.model || "未选择"} ·{" "}
        {resolved.delivery === "auto" ? "自动发送" : "草稿确认"}
      </Label>
      <Label muted>{resolved.pe}</Label>
    </>
  ) : (
    <Label muted>
      {config.global.delivery === "auto"
        ? "所有未单独配置的群将在 @你时自动回复。"
        : "所有未单独配置的群将在 @你时生成待确认草稿。"}
    </Label>
  );
}

const styles = StyleSheet.create({
  panel: {
    flex: 1,
    minHeight: 0,
    borderWidth: 1,
    borderRadius: 12,
    overflow: "hidden",
  },
  tabs: {
    flexDirection: "row",
    gap: 20,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  summary: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  columns: { flex: 1, minHeight: 0, flexDirection: "row" },
  directory: { padding: 12, gap: 10, minHeight: 0 },
  rail: { width: "28%", minWidth: 180, maxWidth: 320, borderRightWidth: 1 },
  full: { flex: 1 },
  rows: { gap: 3 },
  groupRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
    borderRadius: 8,
  },
  detail: { flex: 1, minWidth: 0 },
  rulesContent: { padding: 16, gap: 14, width: "100%", maxWidth: 800 },
  notice: { padding: 16, borderRadius: 10, borderWidth: 1, gap: 10 },
});

function ModelPicker({
  hiddenModels,
  defaultModel,
  model,
  cache,
  account,
  workspaceId,
  expanded,
  toggle,
  choose,
}: {
  hiddenModels?: readonly string[];
  defaultModel?: string | null;
  model: string | null;
  cache: string;
  account: string;
  workspaceId: string | null;
  expanded: boolean;
  toggle: () => void;
  choose: (m: string | null) => void;
}) {
  const get = useRpc(modelsRpc);
  const q = useQuery({
    queryKey: [cache, "models", account, workspaceId],
    queryFn: () => get({ account, workspaceId }),
    gcTime: 0,
  });
  const { refetch: refetchModels } = q;
  const retryModels = useCallback(() => {
    void refetchModels();
  }, [refetchModels]);
  const options = q.data ?? [];
  const visible = options.filter(m => !hiddenModels?.includes(m));
  const selected = model ?? defaultModel;
  const unavailable = selected && q.isSuccess && !options.includes(selected);
  return (
    <>
      <Label>模型</Label>
      <Button
        label={
          unavailable
            ? selected + "（当前工作区不可用）"
            : selected || "选择模型"
        }
        onPress={toggle}
      />
      {expanded && q.isFetching && <Label muted>正在读取工作区模型…</Label>}
      {expanded && q.isError && (
        <Button
          label={"读取模型失败，点击重试 · " + q.error.message}
          onPress={retryModels}
        />
      )}
      {expanded && q.isSuccess && !visible.length && (
        <Label muted>{options.length ? "模型均已隐藏，可在提供方设置中恢复" : "当前工作区暂无可用模型"}</Label>
      )}
      {expanded && q.isSuccess && !q.isFetching && (
        <Row>
          {!defaultModel && (
            <Choice
              label="未选择模型"
              active={!selected}
              value={null}
              choose={choose}
            />
          )}
          {visible.map((m) => (
            <Choice
              key={m}
              label={m}
              active={selected === m}
              value={m === defaultModel ? null : m}
              choose={choose}
            />
          ))}
        </Row>
      )}
    </>
  );
}

function WorkspacePicker({
  cache, options, browseDirectory, group, globalId, value, choose,
}: {
  cache: string;
  options: Packet["workspaces"];
  browseDirectory: PluginScreenProps["browseDirectory"];
  group: boolean;
  globalId?: string | null;
  value?: string | null;
  choose: (id: string | null) => void;
}) {
  const paseo = usePaseo();
  const queries = useQueryClient();
  const defaultId = group ? globalId : null;
  const id = value ?? defaultId;
  const current = options.find(w => w.id === id);
  const directory = current?.directory;
  const browse = useCallback(
    () =>
      browseDirectory?.({
        initialDirectory: directory,
        onSelect: async (path) => {
          if (path === directory) return;
          const workspace = await paseo.workspaces.open(path);
          queries.setQueryData<Packet>([cache, "rules"], (packet) => {
            if (!packet) return packet;
            const entry = {
              id: workspace.id,
              directory: workspace.directory ?? path,
              name: workspace.name ?? path,
            };
            return {
              ...packet,
              workspaces: [...packet.workspaces.filter((w) => w.id !== entry.id), entry],
            };
          });
          choose(workspace.id === defaultId ? null : workspace.id);
        },
      }),
    [browseDirectory, cache, choose, defaultId, directory, paseo.workspaces, queries],
  );
  const clearWorkspace = useCallback(() => choose(null), [choose]);
  return (
    <>
      <Label>回复工作区</Label>
      <Row>
        <Button label="选择工作区" onPress={browse} disabled={!browseDirectory} />
        <Label muted>{directory || current?.name || (id ? "工作区已不可用" : "助手默认工作区")}</Label>
        {!!value && <Button label={group ? "使用全局工作区" : "恢复默认工作区"} onPress={clearWorkspace} />}
      </Row>
      {!browseDirectory && <Label muted>请更新 Paseo 客户端以浏览文件夹</Label>}
    </>
  );
}
