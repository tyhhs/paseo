import { useMutation } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { z } from "zod";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { useFetchQuery } from "@/data/query";
import { useHostRuntimeClient, useHostRuntimeConnectionStatus } from "@/runtime/host-runtime";

const pluginId = "feishu-assistant";
const environment = z.object({
  python: z.string(),
  lark: z.string(),
  installing: z.boolean(),
  error: z.string(),
});
const actions = {
  global: "开启主机插件功能",
  install: "安装飞书助手",
  enable: "启用飞书助手",
  reload: "重新加载插件",
  runtime: "安装 LarkAgentX",
} as const;

type HostClient = NonNullable<ReturnType<typeof useHostRuntimeClient>>;

async function inspectFeishuHost(client: HostClient) {
  const { config } = await client.getDaemonConfig();
  if (!config.pluginsEnabled) {
    return {
      action: "global" as const,
      message: "主机的插件功能已关闭。开启后，其他已启用的插件也会运行。",
    };
  }
  const plugin = (await client.listPlugins()).find((p) => p.id === pluginId);
  if (!plugin) return { action: "install" as const, message: "此主机尚未安装飞书助手。" };
  if (!plugin.enabled) {
    return { action: "enable" as const, message: "此主机已安装飞书助手，尚未启用。" };
  }
  if (plugin.status !== "running") {
    return { action: "reload" as const, message: plugin.error || "飞书助手尚未运行。" };
  }
  const env = environment.parse(
    await client.invokePluginRpc(pluginId, "environment", { install: false }),
  );
  const message = [
    env.python || "未找到 Python 3",
    env.lark ? "LarkAgentX " + env.lark : "LarkAgentX 未就绪",
    env.error,
  ]
    .filter(Boolean)
    .join(" · ");
  let action: "waiting" | "ready" | "runtime" = "runtime";
  if (env.installing) action = "waiting";
  else if (env.lark) action = "ready";
  return { action, message };
}

type SetupStep = Awaited<ReturnType<typeof inspectFeishuHost>>["action"];

async function applyFeishuHostStep(client: HostClient, step: SetupStep | undefined) {
  switch (step) {
    case "global":
      await client.patchDaemonConfig({ pluginsEnabled: true });
      break;
    case "install":
      await client.installPluginSource({
        source: client.getLastServerInfoMessage()?.features?.bundledFeishuAssistant
          ? "bundled:feishu-assistant"
          : "~/.paseo/feishu-assistant/release/candidate/feishu-assistant",
      });
      break;
    case "enable":
      await client.enablePlugin(pluginId);
      break;
    case "reload":
      await client.reloadPlugin(pluginId);
      break;
    case "runtime":
      await client.invokePluginRpc(pluginId, "environment", { install: true });
      break;
  }
}

function resolveHostSetupView({
  online,
  step,
  checkMessage,
  checkError,
  applyError,
}: {
  online: boolean;
  step: SetupStep | undefined;
  checkMessage?: string;
  checkError: Error | null;
  applyError: Error | null;
}) {
  const statusText = !online
    ? "主机尚未连接，连接后会自动检查。"
    : checkError?.message || checkMessage || "正在检查目标主机…";
  const actionLabel =
    online && step && step in actions && !checkError
      ? actions[step as keyof typeof actions]
      : null;
  const applyErrorText = applyError
    ? applyError.message +
      (step === "install"
        ? "。请更新目标主机的 Paseo，或将飞书助手分发到该主机的插件发布目录后重试。"
        : "")
    : null;
  return {
    statusText,
    waiting: online && step === "waiting",
    ready: online && step === "ready" && !checkError,
    actionLabel,
    applyErrorText,
  };
}

export function FeishuHostSetup({
  id,
  label,
  canOpen,
  onClose,
  onReady,
}: {
  id: string;
  label: string;
  canOpen: boolean;
  onClose(): void;
  onReady(): void;
}) {
  const client = useHostRuntimeClient(id);
  const online = useHostRuntimeConnectionStatus(id) === "online" && !!client;
  const check = useFetchQuery({
    queryKey: ["feishu-host-setup", id],
    dataShape: "value",
    staleTimeMs: 0,
    enabled: online,
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      if (!client) throw Error("主机尚未连接");
      return inspectFeishuHost(client);
    },
    refetchInterval: (q) => (q.state.data?.action === "waiting" ? 2000 : false),
  });
  const step = check.data?.action;
  const apply = useMutation({
    mutationFn: async () => {
      if (!online || !client) throw Error("请重新连接目标主机");
      await applyFeishuHostStep(client, step);
    },
    onSettled: () => check.refetch(),
  });
  const header = useMemo(() => ({ title: label + " · 环境检查" }), [label]);
  const { mutate: runStep, reset: resetApply } = apply;
  const { refetch: refetchCheck } = check;
  const handleApply = useCallback(() => runStep(), [runStep]);
  const handleRecheck = useCallback(() => {
    resetApply();
    void refetchCheck();
  }, [refetchCheck, resetApply]);
  const view = resolveHostSetupView({
    online,
    step,
    checkMessage: check.data?.message,
    checkError: check.error,
    applyError: apply.error,
  });
  const busy = apply.isPending || check.isFetching;
  return (
    <AdaptiveModalSheet visible header={header} onClose={onClose}>
      <View style={styles.body}>
        <Text style={styles.text}>{view.statusText}</Text>
        {view.waiting && <Text style={styles.text}>正在安装 LarkAgentX…</Text>}
        {view.applyErrorText && <Text style={styles.text}>{view.applyErrorText}</Text>}
        {view.actionLabel && (
          <Button variant="default" disabled={busy} onPress={handleApply}>
            {view.actionLabel}
          </Button>
        )}
        {view.ready && (
          <Button variant="default" disabled={!canOpen || check.isFetching} onPress={onReady}>
            {canOpen ? "继续切换" : "正在加载插件界面…"}
          </Button>
        )}
        <Button variant="outline" disabled={!online || busy} onPress={handleRecheck}>
          重新检查
        </Button>
      </View>
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: { padding: theme.spacing[4], gap: theme.spacing[3], alignItems: "flex-start" },
  text: { color: theme.colors.foreground },
}));
