import type { Theme } from "@/styles/theme";
import { Text, View } from "react-native";
import { Folder, GitBranch, Globe } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { HostStatusDot } from "@/components/host-status-dot";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import { useHosts, useHostRuntimeConnectionStatus } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { selectSidebarConversations } from "./sidebar-conversation-list";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedFolder = withUnistyles(Folder, mutedIcon);
const ThemedGlobe = withUnistyles(Globe, mutedIcon);
const ThemedGitBranch = withUnistyles(GitBranch, mutedIcon);

export function ProjectHoverDetails({
  project,
  displayName,
}: {
  project: SidebarProjectEntry;
  displayName: string;
}) {
  return (
    <>
      <Text style={styles.title}>{displayName}</Text>
      {project.hosts.map((host) => (
        <ProjectHostDetails key={host.serverId} project={project} host={host} />
      ))}
    </>
  );
}

function ProjectHostDetails({
  project,
  host,
}: {
  project: SidebarProjectEntry;
  host: SidebarProjectEntry["hosts"][number];
}) {
  const { t } = useTranslation();
  const { serverId, iconWorkingDir } = host;
  const label = useHosts().find((h) => h.serverId === serverId)?.label ?? serverId;
  const status = useHostRuntimeConnectionStatus(serverId);
  const layouts = useWorkspaceLayoutStore((s) => s.conversationsByWorkspace);
  const workspaces = project.workspaces.filter((w) => w.serverId === serverId);
  const count = useSessionStore((s) =>
    workspaces.reduce(
      (total, w) =>
        total +
        selectSidebarConversations(
          s.sessions,
          serverId,
          w.workspaceId,
          w.workspaceDirectory,
          layouts[w.workspaceKey],
          undefined,
          () => "",
        ).length,
      0,
    ),
  );
  const rootWorkspace = workspaces.find((w) => w.workspaceDirectory === iconWorkingDir);
  const branch = useSessionStore(
    (s) =>
      rootWorkspace &&
      s.sessions[serverId]?.workspaces.get(rootWorkspace.workspaceId)?.gitRuntime?.currentBranch,
  );
  return (
    <View style={styles.host}>
      <View style={styles.row}>
        <ThemedGlobe size={15} />
        <Text style={styles.text}>
          {label} · {t("sidebar.project.chatCount", { count })}
        </Text>
      </View>
      <View style={styles.row}>
        <HostStatusDot serverId={serverId} />
        <Text style={styles.text}>{t(`common.connectionStatus.${status}`)}</Text>
      </View>
      {branch && (
        <View style={styles.row}>
          <ThemedGitBranch size={15} />
          <Text style={styles.text}>{branch}</Text>
        </View>
      )}
      {iconWorkingDir && (
        <View style={styles.row}>
          <ThemedFolder size={15} />
          <Text selectable style={styles.text}>
            {iconWorkingDir}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  host: { gap: theme.spacing[2] },
  row: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  title: {
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.semibold,
    fontSize: theme.fontSize.base,
  },
  text: { flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: theme.fontSize.base },
}));
