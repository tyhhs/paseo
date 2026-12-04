import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Image, StyleSheet, Pressable, ScrollView, View } from "react-native";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Modal } from "@getpaseo/plugin/client/react-native";
import {
  controlRpc,
  environmentRpc,
  loginRpc,
  profileRpc,
  statusRpc,
} from "../shared/contracts.js";
import { Button, Choice, Label, Palette, Row, useColors } from "./ui.js";

type Status = ReturnType<typeof statusRpc.output.parse>;

function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const colors = useColors();
  return (
    <Modal open title={title} onOpenChange={close}>
      <Modal.Content>
        <Palette.Provider value={colors}>{children}</Palette.Provider>
      </Modal.Content>
    </Modal>
  );
}

function useEnvironment(host: string) {
  const environment = useRpc(environmentRpc);
  const env = useQuery({
    queryKey: ["feishu/" + host, "environment"],
    queryFn: () => environment({ install: false }),
    staleTime: 60000,
    retry: false,
    refetchInterval: (q) => (q.state.data?.installing ? 2000 : false),
  });
  const setup = useMutation({
    mutationFn: (install: boolean) => environment({ install }),
    onSuccess: () => env.refetch(),
  });
  return { env, setup };
}
function EnvironmentDialog({
  env,
  setup,
  close,
}: ReturnType<typeof useEnvironment> & { close: () => void }) {
  return (
    <Dialog title="环境设置" close={close}>
      <Label>
        {env.data
          ? [
              env.data.python || "Python 不可用",
              env.data.lark ? "LarkAgentX " + env.data.lark : "LarkAgentX 未就绪",
            ].join(" · ")
          : "正在检查环境…"}
      </Label>
      <Row>
        <Choice label="检查环境" value={false} choose={setup.mutate} disabled={setup.isPending} />
        {env.data && !env.data.lark && (
          <Choice
            label={env.data.installing ? "正在安装…" : "安装 LarkAgentX"}
            active
            value={true}
            choose={setup.mutate}
            disabled={env.data.installing || setup.isPending}
          />
        )}
      </Row>
      <Label muted>{setup.error?.message || env.error?.message || env.data?.error}</Label>
    </Dialog>
  );
}

function useAccountName(host: string, status: Status) {
  const profile = useRpc(profileRpc);
  const loggedIn = status.hasCredentials;
  const user = useQuery({
    queryKey: ["feishu/" + host, "profile", status.account, status.identity],
    queryFn: () => profile({ account: status.account }),
    enabled: loggedIn,
    staleTime: 300000,
    retry: false,
  });
  return user.data || (status.name !== status.identity && status.name) || "飞书账号";
}

export function Setup({
  host,
  hostSelection,
  status,
  refresh,
}: Pick<PluginScreenProps, "host" | "hostSelection"> & { status: Status; refresh: () => void }) {
  const colors = useColors();
  const [settings, setSettings] = useState(false);
  const { env, setup } = useEnvironment(host.id);
  const [choosingHost, setChoosingHost] = useState(false);
  const toggleHost = useCallback(() => setChoosingHost((open) => !open), []);
  const closeHost = useCallback(() => setChoosingHost(false), []);
  const [confirm, setConfirm] = useState(false);
  const auth = useLogin(host.id, status.account);
  const control = useRpc(controlRpc);
  const listen = useMutation({
    mutationFn: (action: "start" | "pause") => control({ account: status.account, action }),
    onSettled: () => refresh(),
  });
  const loggedIn = status.hasCredentials;
  const name = useAccountName(host.id, status);
  const openSettings = useCallback(() => setSettings(true), []);
  const closeSettings = useCallback(() => setSettings(false), []);
  const cancelSwitch = useCallback(() => setConfirm(false), []);
  const beginLogin = auth.begin.mutate;
  const confirmedSwitch = useCallback(() => {
    setConfirm(false);
    beginLogin(true);
  }, [beginLogin]);
  const barStyle = useMemo(
    () => [styles.bar, { backgroundColor: colors.surface1, borderColor: colors.border }],
    [colors],
  );
  const dividerStyle = useMemo(
    () => [styles.divider, { backgroundColor: colors.border }],
    [colors],
  );
  const statusDot = useMemo(
    () => [
      styles.dot,
      {
        backgroundColor:
          status.enabled && ["监听运行中", "复用已有监听"].includes(status.listener)
            ? colors.statusSuccess
            : colors.foregroundMuted,
      },
    ],
    [status.enabled, status.listener, colors],
  );
  const ready = !!env.data?.lark;
  const startLogin = useCallback(() => {
    if (!ready) {
      setSettings(true);
      return;
    }
    if (status.enabled) setConfirm(true);
    else beginLogin(false);
  }, [ready, status.enabled, beginLogin]);
  const swapping = auth.pending || auth.begin.isPending;
  const issue = listen.error?.message || auth.error || status.error;
  return (
    <>
      <View style={styles.titleRow}>
        <Label strong>飞书助手</Label>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="环境设置"
          onPress={openSettings}
          style={styles.icon}
        >
          <Icon name="Settings" size={18} color={colors.foregroundMuted} />
        </Pressable>
      </View>
      <View style={barStyle}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.line}
        >
          <Button
            label={host.label + " ⌄"}
            onPress={toggleHost}
            disabled={swapping || listen.isPending}
          />
          <View style={dividerStyle} />
          <Icon name="User" size={16} color={colors.foregroundMuted} />
          <Label>{loggedIn ? name : "未登录"}</Label>
          <Button
            label={loggedIn ? "切换账号" : "登录"}
            active={!loggedIn}
            disabled={swapping}
            onPress={startLogin}
          />
          <View style={styles.spacer} />
          <View style={statusDot} />
          <Label muted>{status.enabled ? status.listener : "未监听"}</Label>
          {loggedIn && (
            <Choice
              label={status.enabled ? "暂停监听" : "启用监听"}
              disabled={listen.isPending || swapping}
              value={status.enabled ? ("pause" as const) : ("start" as const)}
              choose={listen.mutate}
            />
          )}
        </ScrollView>
        {choosingHost && (
          <HostChooser
            host={host}
            hostSelection={hostSelection}
            status={status}
            dismiss={closeHost}
          />
        )}
      </View>
      {issue && <Label>{issue}</Label>}
      {settings && <EnvironmentDialog env={env} setup={setup} close={closeSettings} />}
      {confirm && (
        <Dialog title="切换飞书账号？" close={cancelSwitch}>
          <Label>
            切换账号将暂停 {name} 在 {host.label} 的监听。登录后可手动启用。
          </Label>
          <Row>
            <Button label="取消" onPress={cancelSwitch} />
            <Button active label="暂停监听并切换账号" onPress={confirmedSwitch} />
          </Row>
        </Dialog>
      )}
      <LoginDialog auth={auth} />
    </>
  );
}

function LoginDialog({ auth }: { auth: ReturnType<typeof useLogin> }) {
  if (!auth.attempt) return null;
  return (
    <Dialog title="登录飞书" close={auth.dismiss}>
      <QrFeedback state={auth.state} pending={auth.pending} />
      {!!auth.error && <Label>{auth.error}</Label>}
      <Button
        label={auth.pending ? "取消授权" : "关闭"}
        disabled={auth.state?.stage === "applying" || auth.cancelling}
        onPress={auth.dismiss}
      />
    </Dialog>
  );
}

function HostChooser({
  host,
  hostSelection,
  status,
  dismiss,
}: Pick<PluginScreenProps, "host" | "hostSelection"> & { status: Status; dismiss: () => void }) {
  const [target, select] = useState("");
  const pause = useRpc(controlRpc);
  const options = hostSelection?.hosts ?? [{ serverId: host.id, label: host.label }];
  const next = options.find((h) => h.serverId === target && h.available !== false);
  const prepare = hostSelection?.prepare;
  const inspect = useCallback(
    (id: string) => {
      if (prepare) prepare(id, () => select(id));
      else select(id);
    },
    [prepare],
  );
  const change = useMutation({
    mutationFn: async () => {
      if (!next || !hostSelection) return;
      await pause({ action: "pause", account: status.account });
      hostSelection.select(next.serverId);
    },
  });
  const close = useCallback(() => {
    if (!change.isPending) dismiss();
  }, [change.isPending, dismiss]);
  return (
    <View style={styles.hostMenu}>
      <Label muted>选择监听主机</Label>
      {options.map((h) => {
        const current = h.serverId === host.id;
        let suffix = "";
        if (current) suffix = " · 当前主机";
        else if (h.available === false) suffix = " · 待检查";
        return (
          <Choice
            key={h.serverId}
            label={h.label + suffix}
            value={h.serverId}
            choose={inspect}
            active={current}
            disabled={current || (!hostSelection?.prepare && h.available === false)}
          />
        );
      })}
      {options.length === 1 && <Label muted>当前只配对了一台主机。</Label>}
      {next && (
        <Dialog title="切换监听主机？" close={close}>
          <Label strong>
            {host.label} → {next.label}
          </Label>
          <Label>
            切换后将停止 {host.label} 的监听。请在 {next.label} 确认账号后启用监听。
          </Label>
          {!!change.error && <Label>{change.error.message}</Label>}
          <Row>
            <Button label="取消" onPress={close} disabled={change.isPending} />
            <Button
              active
              label="停止监听并切换"
              disabled={change.isPending}
              onPress={change.mutate}
            />
          </Row>
        </Dialog>
      )}
    </View>
  );
}

function useLogin(host: string, account: string) {
  const client = useQueryClient(),
    login = useRpc(loginRpc);
  const [attempt, setAttempt] = useState("");
  const begin = useMutation({
    mutationFn: (confirmPause: boolean) => login({ action: "start", account, confirmPause }),
    onSuccess: (v) => {
      client.setQueryData(["feishu/" + host, "login", v.attempt], v);
      setAttempt(v.attempt);
      void client.invalidateQueries({ queryKey: ["feishu/" + host, "status"] });
    },
  });
  const qr = useQuery({
    queryKey: ["feishu/" + host, "login", attempt],
    enabled: !!attempt,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const v = await login({ action: "poll", account, attempt });
      if (v.stage === "done")
        await Promise.all([
          client.invalidateQueries({ queryKey: ["feishu/" + host, "status"] }),
          client.invalidateQueries({ queryKey: ["feishu/" + host, "profile"] }),
        ]);
      return v;
    },
    refetchInterval: (q) =>
      q.state.error || ["done", "expired", "failed"].includes(q.state.data?.stage ?? "")
        ? false
        : 1000,
  });
  const cancel = useMutation({
    mutationFn: () => login({ action: "cancel", account, attempt }),
    onSuccess: () => setAttempt(""),
  });
  const pending = !!attempt && !["done", "expired", "failed"].includes(qr.data?.stage ?? "");
  const dismiss = () => {
    if (qr.data?.stage === "applying" || cancel.isPending) return;
    if (pending && !qr.error) cancel.mutate();
    else setAttempt("");
  };
  return {
    attempt,
    begin,
    pending,
    state: qr.data,
    dismiss,
    cancelling: cancel.isPending,
    error: begin.error?.message || qr.error?.message || cancel.error?.message,
  };
}
function QrFeedback({
  state,
  pending,
}: {
  state?: { image: string; stage: string; message: string };
  pending: boolean;
}) {
  const source = useMemo(() => ({ uri: state?.image }), [state?.image]);
  return (
    <>
      {!!state?.image && (
        <Image accessibilityLabel="飞书授权二维码" source={source} style={styles.qr} />
      )}
      {pending && (
        <Label muted>
          {(
            {
              scanned: "已扫码，请在手机飞书上确认",
              waiting: "用要授权的飞书账号扫码，授权完成后可启用监听",
              applying: "正在保存授权账号",
            } as Record<string, string>
          )[state?.stage ?? ""] ?? "正在连接飞书…"}
        </Label>
      )}
      {!!state?.message && <Label>{state.message}</Label>}
      {state?.stage === "done" && <Label muted>授权成功，可启用监听</Label>}
    </>
  );
}
const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  icon: { padding: 6 },
  bar: { borderWidth: 1, borderRadius: 8 },
  line: {
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  hostMenu: { alignItems: "flex-start", padding: 12, gap: 6 },
  divider: { width: 1, height: 18 },
  spacer: { flexGrow: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  qr: { width: 166, height: 166, backgroundColor: "#fff" },
});
