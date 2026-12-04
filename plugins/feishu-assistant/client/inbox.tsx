import { useMemo, useCallback, useState } from "react";
import { StyleSheet, Pressable, Text, View, ScrollView } from "react-native";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useRpc,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import {
  actionRpc,
  detailRpc,
  listRpc,
  statusRpc,
  type Detail,
} from "../shared/contracts.js";
import {
  Button,
  Choice,
  Input,
  Label,
  NavItem,
  Palette,
  Row,
  useColors,
} from "./ui.js";
import { Setup } from "./setup.js";
import { RulePage } from "./rules.js";

function useStatus(host: string) {
  const get = useRpc(statusRpc);
  return useQuery({
    queryKey: ["feishu/" + host, "status"],
    queryFn: () => get({}),
    refetchInterval: 5000,
    retry: false,
    gcTime: 0,
  });
}
export function InboxScreen(props: PluginScreenProps) {
  const status = useStatus(props.host.id);
  return (
    <Palette.Provider value={props.theme.colors}>
      {status.data ? (
        <Screen
          key={props.host.id + "/" + status.data.account}
          {...props}
          account={status.data.account}
        />
      ) : (
        <Label>{status.error?.message || "正在连接飞书助手…"}</Label>
      )}
    </Palette.Provider>
  );
}
function Screen({
  host,
  hostSelection,
  layout,
  navigation,
  browseDirectory,
  hiddenModels,
  account,
}: PluginScreenProps & { account: string }) {
  const [filter, setFilter] = useState<keyof typeof filters>("draft");
  const cache = "feishu/" + host.id + "/" + account;
  const query = useStatus(host.id);
  const [page, setPage] = useState<"inbox" | "rules">("inbox");
  const [chat, selectChat] = useState("");
  const [selection, select] = useState(0);
  const status = query.data;
  const openAgent = useCallback(
    (agentId: string) => navigation?.openAgent({ agentId }),
    [navigation]
  );
  const openRule = useCallback((id: string) => {
    selectChat(id);
    setPage("rules");
  }, []);

  const c = useColors();
  const screenStyle = useMemo(
    () =>
      ({
        flex: 1,
        backgroundColor: c.surface0,
        padding: layout.compact ? 12 : 24,
        gap: 12,
      } as const),
    [layout.compact, c]
  );
  const tabStyle = useMemo(() => [styles.tabs, { borderColor: c.border }], [c]);
  const switchFilter = useCallback((next: keyof typeof filters) => {
    setFilter(next);
    select(0);
  }, []);
  const listening =
    !!status?.enabled && ["监听运行中", "复用已有监听"].includes(status.listener);
  return (
    <View style={screenStyle}>
      {status && (
        <Setup
          host={host}
          hostSelection={hostSelection}
          status={status}
          refresh={query.refetch}
        />
      )}
      <View style={tabStyle} accessibilityRole="tablist">
        <NavItem
          label="收件箱"
          primary
          selected={page === "inbox"}
          value={"inbox" as const}
          choose={setPage}
        />
        <NavItem
          label="回复规则"
          primary
          selected={page === "rules"}
          value={"rules" as const}
          choose={setPage}
        />
      </View>
      {page === "rules" ? (
        <RulePage
          account={account}
          cache={cache}
          chat={chat}
          compact={layout.compact}
          browseDirectory={browseDirectory}
          hiddenModels={hiddenModels}
          listening={listening}
        />
      ) : (
        <InboxPane
          account={account}
          cache={cache}
          compact={layout.compact}
          filter={filter}
          selection={selection}
          status={status}
          switchFilter={switchFilter}
          select={select}
          openAgent={navigation ? openAgent : undefined}
          openRule={openRule}
        />
      )}
    </View>
  );
}
function InboxPane({
  account,
  cache,
  compact,
  filter,
  selection,
  status,
  switchFilter,
  select,
  openAgent,
  openRule,
}: {
  account: string;
  cache: string;
  compact: boolean;
  filter: keyof typeof filters;
  selection: number;
  status?: ReturnType<typeof useStatus>["data"];
  switchFilter: (next: keyof typeof filters) => void;
  select: (id: number) => void;
  openAgent?: (agentId: string) => void;
  openRule: (chatId: string) => void;
}) {
  const c = useColors();
  const columns = useMemo(
    () =>
      ({
        flex: 1,
        flexDirection: compact ? "column" : "row",
        gap: 16,
      } as const),
    [compact]
  );
  const listColumn = useMemo(
    () =>
      ({
        display: compact && selection ? "none" : "flex",
        flex: compact || !selection ? 1 : undefined,
        flexShrink: 0,
        width: compact || !selection ? undefined : 300,
      } as const),
    [compact, selection]
  );
  const hasCredentials = !!status?.hasCredentials;
  return (
    <>
      <FilterStrip
        filter={filter}
        pending={hasCredentials ? status.pending : 0}
        disabled={!hasCredentials}
        choose={switchFilter}
      />
      {!hasCredentials ? (
        <View style={styles.emptyDetail}>
          <Icon name="Inbox" size={28} color={c.foregroundMuted} />
          <Label muted>登录飞书后查看收件箱</Label>
        </View>
      ) : (
        <View style={columns}>
          <View style={listColumn}>
            <List
              filter={filter}
              account={account}
              cache={cache}
              selected={selection}
              select={select}
            />
          </View>
          {selection > 0 ? (
            <View style={styles.fill}>
              {compact && (
                <Choice label="返回收件箱" value={0} choose={select} />
              )}
              <Reader
                key={selection}
                account={account}
                id={selection}
                cache={cache}
                identity={status.identity || status.account || ""}
                openAgent={openAgent}
                rule={openRule}
              />
            </View>
          ) : null}
        </View>
      )}
    </>
  );
}
function FilterStrip({
  filter,
  pending,
  disabled,
  choose,
}: {
  filter: keyof typeof filters;
  pending: number;
  disabled: boolean;
  choose: (f: keyof typeof filters) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.filterScroll}
      contentContainerStyle={styles.filters}
    >
      {(Object.keys(filters) as (keyof typeof filters)[]).map((f) => (
        <NavItem
          key={f}
          label={filters[f] + (f === "draft" && pending ? " " + pending : "")}
          selected={filter === f}
          value={f}
          disabled={disabled}
          choose={choose}
        />
      ))}
    </ScrollView>
  );
}
const filters = {
  draft: "待确认",
  active: "处理中",
  sent: "已发送",
  ignored: "已忽略",
  issues: "异常",
} as const;
function List({
  filter,
  account,
  cache,
  selected,
  select,
}: {
  filter: keyof typeof filters;
  cache: string;
  account: string;
  selected: number;
  select: (id: number) => void;
}) {
  const list = useRpc(listRpc);
  const q = useInfiniteQuery({
    queryKey: [cache, "list", filter],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => list({ account, filter, before: pageParam }),
    getNextPageParam: (page) =>
      page.length === 30 ? page.at(-1)?.id : undefined,
    refetchInterval: 5000,
    gcTime: 0,
  });
  return (
    <View style={styles.listStyle}>
      <ScrollView contentContainerStyle={styles.messageSpacing}>
        {q.data?.pages.flat().map((i) => (
          <InboxRow
            key={i.id}
            item={i}
            selected={selected === i.id}
            select={select}
          />
        ))}
        {!q.data?.pages[0]?.length && (
          <Label muted>
            {q.error?.message ||
              (q.isPending ? "加载中…" : "暂无" + filters[filter] + "消息")}
          </Label>
        )}
        {q.hasNextPage && <Button label="加载更多" onPress={q.fetchNextPage} />}
      </ScrollView>
    </View>
  );
}
interface ReaderProps {
  account: string;
  id: number;
  cache: string;
  identity: string;
  rule: (id: string) => void;
  openAgent?: (id: string) => void;
}
function Reader(props: ReaderProps) {
  const get = useRpc(detailRpc);
  const q = useQuery({
    queryKey: [props.cache, "detail", props.id],
    queryFn: () => get({ id: props.id, account: props.account }),
    gcTime: 0,
    refetchInterval: 5000,
  });
  if (!q.data) return <Label>{q.error?.message || "加载中…"}</Label>;
  return <Body {...props} data={q.data} />;
}
function Body({
  data: d,
  account,
  cache,
  identity,
  rule,
  openAgent,
}: ReaderProps & { data: Detail }) {
  const [version, versionAt] = useState(d.version);
  const [body, edit] = useState(d.body);
  const [savedBody, setSavedBody] = useState(d.body);
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState(d.quote);
  const [mention, setMention] = useState(d.mention);
  const [receipt, setReceipt] = useState("");
  const [confirm, setConfirm] = useState(false);
  const client = useQueryClient();
  const run = useRpc(actionRpc);
  const editBody = useCallback((v: string) => {
    edit(v);
    setConfirm(false);
  }, []);
  const toggleQuote = useCallback(() => {
    setQuote(!quote);
    setConfirm(false);
  }, [quote]);
  const toggleMention = useCallback(() => {
    setMention(!mention);
    setConfirm(false);
  }, [mention]);
  const changed = d.version !== version;
  const editable = d.status === "draft";
  const sync = useCallback(() => {
    versionAt(d.version);
    if (d.body !== savedBody) edit(d.body);
    setSavedBody(d.body);
    setQuote(d.quote);
    setMention(d.mention);
    setConfirm(false);
  }, [d, savedBody]);
  const op = useMutation({
    mutationFn: (
      action: "edit" | "send" | "ignore" | "rewrite" | "reconcile"
    ) =>
      run({
        account,
        id: d.id,
        version,
        action,
        body,
        note,
        quote,
        mention,
        receipt,
      }),
    onSuccess: async () => {
      setConfirm(false);
      await client.invalidateQueries({ queryKey: [cache] });
      const fresh = client.getQueryData<Detail>([cache, "detail", d.id]);
      if (fresh) {
        versionAt(fresh.version);
        edit(fresh.body);
        setSavedBody(fresh.body);
      }
    },
  });
  const last = d.messages.at(-1)!;
  const busy = changed || op.isPending;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.detailContent}
    >
      <SourceMessages d={d} />
      {editable ? (
        <Input multi value={body} set={editBody} placeholder="编辑回复正文" />
      ) : (
        <RecordedReply d={d} />
      )}
      {editable && (
        <Row>
          {!last.root && (
            <Button
              label={quote ? "引用原消息" : "直接回复"}
              active={quote}
              onPress={toggleQuote}
            />
          )}
          {!last.dm && (
            <Button
              label={"@" + last.who}
              active={mention}
              onPress={toggleMention}
            />
          )}
        </Row>
      )}
      {changed && <Button label="草稿有更新，载入最新版本" onPress={sync} />}
      {(editable || d.status === "failed") && (
        <>
          <Input
            value={note}
            set={setNote}
            placeholder="重写时的补充要求（可选）"
          />
          <Row>
            {editable && (
              <>
                <Choice
                  label="保存草稿"
                  disabled={busy}
                  value={"edit" as const}
                  choose={op.mutate}
                />
                <Choice
                  active
                  label="发送…"
                  disabled={busy || !body.trim()}
                  value={true}
                  choose={setConfirm}
                />
              </>
            )}
            <Choice
              label="重新生成"
              disabled={busy}
              value={"rewrite" as const}
              choose={op.mutate}
            />
            <Choice
              label="忽略"
              disabled={busy}
              value={"ignore" as const}
              choose={op.mutate}
            />
          </Row>
        </>
      )}
      {confirm && !changed && (
        <View style={styles.confirmation}>
          <Label>
            以 {identity} 发送至 {d.name}（{d.chat}）
          </Label>
          <Label>{body}</Label>
          <Row>
            <Choice
              active
              label="确认发送"
              disabled={op.isPending}
              value={"send" as const}
              choose={op.mutate}
            />
            <Choice label="取消" value={false} choose={setConfirm} />
          </Row>
        </View>
      )}
      {d.status === "uncertain" && (
        <>
          <Input
            value={receipt}
            set={setReceipt}
            placeholder="在飞书核对后输入消息回执 ID"
          />
          <Choice
            label="核对回执"
            disabled={busy}
            value={"reconcile" as const}
            choose={op.mutate}
          />
        </>
      )}
      <Row>
        {!last.dm && <Choice label="查看群规则" value={d.chat} choose={rule} />}{" "}
        {d.agent && openAgent ? (
          <Choice label="打开智能体会话" value={d.agent} choose={openAgent} />
        ) : null}
      </Row>
      {op.error && <Label>{op.error.message}</Label>}
    </ScrollView>
  );
}

function InboxRow({
  item: i,
  selected,
  select,
}: {
  item: Pick<Detail, "name" | "time" | "id" | "sender" | "preview">;
  selected: boolean;
  select: (id: number) => void;
}) {
  const c = useColors();
  const open = useCallback(() => select(i.id), [select, i.id]);
  const rowStyle = useMemo(
    () =>
      ({
        padding: 12,
        gap: 5,
        borderRadius: 8,
        backgroundColor: selected ? c.surface2 : c.surface1,
      } as const),
    [selected, c]
  );
  const previewStyle = useMemo(
    () => ({ color: c.foregroundMuted } as const),
    [c]
  );
  return (
    <Pressable accessibilityRole="button" onPress={open} style={rowStyle}>
      <Row>
        <Label strong>{i.name}</Label>
        <Label muted>
          {new Date(i.time * 1000).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </Label>
      </Row>
      <Text numberOfLines={2} style={previewStyle}>
        {i.sender} · {i.preview}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: "row", gap: 18, borderBottomWidth: 1 },
  filterScroll: { flexGrow: 0, flexShrink: 0 },
  filters: { alignItems: "center", flexDirection: "row", gap: 5 },
  fill: { flex: 1 },
  emptyDetail: { flex: 1, alignItems: "center", justifyContent: "center" },
  listStyle: { flex: 1, gap: 12 },
  messageSpacing: { gap: 4 },
  detailContent: { gap: 12, padding: 8 },
  confirmation: { gap: 8 },
});

function SourceMessages({ d }: { d: Detail }) {
  const last = d.messages.at(-1)!;
  return (
    <>
      <Label strong>{d.name}</Label>
      <Label muted>
        {[
          d.model || "未选模型",
          "规则 v" + d.ruleVersion,
          last.root ? "话题 " + last.root : "主会话",
        ].join(" · ")}
      </Label>
      {d.newerMessage && <Label muted>有新消息，请核对后再发送此回复。</Label>}
      {d.messages.map((m) => (
        <View key={m.msg} style={styles.messageSpacing}>
          <Label muted>
            {m.who} · {new Date(m.time * 1000).toLocaleString()}
          </Label>
          <Label>{m.text}</Label>
        </View>
      ))}
      <Label strong>{d.status === "sent" ? "已发送回复" : "回复草稿"}</Label>
    </>
  );
}
function RecordedReply({ d }: { d: Detail }) {
  return (
    <>
      <Label>{d.body || d.error || "等待处理"}</Label>
      {!!d.error && d.body !== "" && <Label>{d.error}</Label>}
      {d.status === "sent" && (
        <Label muted>
          {d.automatic ? "自动发送" : "人工确认"} · 回执 {d.receipt}
        </Label>
      )}
    </>
  );
}
